import { roomChoices, preferredRoom, parseLiveRoom } from "./room-sync.ts";
import { partyMeal, requestedMode } from "./auto-reply.ts";
import {
  ownerByDigest,
  deviceRequest,
  claim,
  queueAutomatic,
} from "./desktop.ts";
let desktop:
  | { roomId: string; anchor?:string; synced?:boolean; boot: string; run: string | null; sender: boolean; connected?:boolean; seenAt?:number; roomStatus?:string; reason?:string; version?:string }
  | undefined;
let deviceSeen = 0;
import { addressViewer, servicePolicy, policyVersion, publicCurrency } from "./voice-policy.ts";
import { questionRequest } from "./library-qa.ts";
import { sourceSnapshot } from "./library-qa-sources.ts";
import { DraftError, destination, draftRequest, materializeDraft } from "./library-drafts.ts";
import { dialogue, needs, viewerRecall } from "./dialogue.ts";
import {
  analyze,
  revision,
  type Context,
  type Options,
  type Choice,
} from "./agent.ts";
import { forecast, village, villageVersion } from "./local-guide.ts";
import { pairDesktop, source } from "./collector.ts";
import { bindings, singleStore } from "./bindings.ts";
import { buildReport } from "./report.ts";
import pg, { type PoolClient } from "pg";
import { randomBytes, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline, type TideEvent } from "./pipeline.ts";
import { safeAvatarUrl } from "./studio/display-user.mjs";
import { fitsPublicReply, publicParts, publicDraftFor, maxReplyLength } from "./public-reply-budget.ts";
import { finishReplyAttempt, scheduleReplyEcho, settleReplyEchoes } from "./reply-echo.ts";
import { audienceChat, displayStaffRow, liveStaff, participantRoles, participantSettings, saveParticipantSettings } from "./participants.ts";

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
class Denied extends Invalid {}
function lockedDesk(){
  return { access:"locked", singleStore:true, workspace:"",configured:null,plan:null,view:null,items:[],sessions:[],events:[] };
}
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
function publicConnection(owner:string, desired?:string|null, live?:boolean){
  const matched=desktop && (desktop.anchor??desktop.roomId)===bindings().get(owner)?.room && Date.now()-deviceSeen<8000 ? desktop : null;
  const correct=!!matched && (!desired || matched.roomId===desired) && (live===undefined || Boolean(matched.run)===live);
  return { connected:!!matched?.connected, roomStatus:correct ? matched?.roomStatus??"idle":"idle",
    targetRoom:matched?.roomId??null, synced:!!(correct && matched?.synced),
    sender:!!(correct && matched?.sender), reason:matched?.reason??"device_offline", version:matched?.version??null,
    seenAt:matched?.seenAt??null };
}
function authorized(owner: string, code: string) {
  return roomChoices(owner).includes(code);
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

async function viewerContext(
  c: PoolClient,
  session: string,
  viewer: string | undefined,
  content: string,
  occurred: string | Date,
  received: Date,
  seq: string | null,
  k: Knowledge,
) {
  if (!viewer) return {};
  const { rows } = await c.query(
    `SELECT event_id,payload FROM events WHERE session_id=$1 AND ${audienceChat}
    AND payload->>'viewer'=$2 AND received >= $4::timestamptz-interval '10 minutes' AND received < $4::timestamptz+interval '1 millisecond'
    AND occurred BETWEEN $3::timestamptz-interval '10 minutes' AND $3
    AND ($5::bigint IS NULL OR seq<$5) AND NOT coalesce((payload->>'ignored')::boolean,false)
    AND coalesce(payload->>'intent','') NOT IN ('互动','问候') ORDER BY occurred DESC,seq DESC LIMIT 6`,
    [session, viewer, occurred, received, seq],
  );
  const slots: Context = dialogue(
    content,
    rows,
    k.options.merchant ? k.items.filter((r) => r.valid) : [],
  );
  const chain = [];
  for (const { payload } of rows) {
    if (payload.blocked) break;
    const original = String(payload.content).slice(0, 180);
    chain.unshift(
      original.replace(/\d{7,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[隐去]"),
    );
    if (/换个话题|重新开始|不说这个|不聊.{0,6}了/.test(original)) break;
  }
  if (!/换个话题|重新开始|不说这个|不聊.{0,6}了/.test(content))
    slots.turns = chain;
  const latest = rows[0]?.payload;
  if (
    latest &&
    (latest.scene === "负面反馈" ||
      ["服务反馈", "口味反馈", "售后"].includes(latest.intent)) &&
    /就是|那道|那份|这道|那天|上周|昨天.*吃|到店吃|私信|客服|处理|解决|态度|确实|怎么联系|联系谁|谁管|没人管|有结果|核实了/.test(
      content,
    ) &&
    !/换个话题|不说这个|想买|推荐|多少钱|天气|日落/.test(content)
  ) {
    slots.complaint = true;
    slots.previous = rows[0].event_id;
    slots.trail = [rows[0].event_id];
  }
  return slots;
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
 WHERE session_id=$1 AND received>=now()-interval '120 seconds' AND kind<>'staff_chat'
 AND event_id NOT IN (SELECT event_id FROM tide_legacy_staff($1)) ORDER BY seq DESC LIMIT 250`,
    [s.id],
  );
  // Session writes are serialized by the existing FOR UPDATE lock. Look up
  // this viewer independently of the room-wide window used for grouping.
  const context: Context = {
    ...(await viewerContext(
      c,
      s.id,
      viewer,
      content,
      event.timestamp,
      new Date(),
      null,
      k,
    )),
    greetingSeed: event.event_id,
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
    k.options.ai && !answer.viewerRecall && answer.priority !== "P3" && !answer.blocked
      ? "queued"
      : "rules";
  const groupStart = duplicate ? same!.payload.groupStart : Date.now();
  return {
    nickname,
    content,
    viewer,
    dialogueVersion: 3,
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
        : answer.viewerRecall ? "按本场该观众原话处理"
        : answer.scene === "问候"
          ? "问候模板"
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
  return c.query(
    `INSERT INTO events(session_id,event_id,source,kind,payload,occurred,received) VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $4='staff_chat' THEN clock_timestamp() ELSE now() END) ON CONFLICT DO NOTHING`,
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
    const staff = origin === "dyhub" && s.mode === "dyhub" && !event.simulated
      ? await liveStaff(c, { id: s.id, owner: s.owner, room: s.room }, event)
      : undefined;
    if (staff) {
      const echo = staff.participantRole === "assistant" && staff.participantEvidence !== "configured_nickname" && event.exactReplyBody;
      const inserted = await record(c, s, event_id, "staff_chat", {
        ...(echo ? { replyBodyExact: true } : {}),
        ...staff, nickname: event.displayNickname ?? (staff.participantRole === "host" ? "主播" : "直播助手"),
        content: event.content, viewer: event.viewer, avatarUrl: event.avatarUrl, timing: event.timing,
      }, timestamp, origin);
      if (echo && inserted.rowCount) await scheduleReplyEcho(c, s.id, { event: event_id });
      return;
    }
    const excludedRoles = [
      ...(event.isAnchor === false ? ["host"] : []),
      ...(event.isSender === false ? ["assistant"] : []),
    ];
    const payload = { ...(await chat(c, s, event)), participantRole: "viewer", avatarUrl: event.avatarUrl,
      ...(excludedRoles.length ? { excludedParticipantRoles: excludedRoles } : {}), timing: event.timing };
    const inserted = await record(c, s, event_id, type, payload, timestamp, origin);
    if (!inserted.rowCount) return;
    if (
      origin === "dyhub" && !event.simulated &&
      Math.abs(Date.now() - Date.parse(timestamp)) < 30000
    )
      await queueAutomatic(c, s, event_id, payload);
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
        `SELECT 1 FROM sessions s WHERE s.id=$1 AND s.owner=$2 AND
          (EXISTS (SELECT 1 FROM review_archives a WHERE a.session_id=s.id)
           OR EXISTS (SELECT 1 FROM next_plans p WHERE p.owner=s.owner AND p.source=s.id))`,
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
      const report = await c.query(
        "SELECT 1 FROM post_jobs WHERE id=$1 AND owner=$2 AND session_id=$3 AND state IN ('completed','partial')",
        [uuid(b.reportId), owner, source],
      );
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
  if (b.action === "start" || b.action === "switchRoom") {
    if(b.mode==="dyhub" && b.workspace!==undefined) check(b.workspace===owner,"工作区已改变，请刷新。");
    const code = b.mode==="dyhub" ? parseLiveRoom(b.room) : room(b.room);
    check(code,"请输入直播间号或 live.douyin.com 直播间链接");
    check(b.action!=="switchRoom" || b.mode==="dyhub","只能切换已授权直播间");
    check(["manual", "demo", "dyhub"].includes(String(b.mode)), "请选择数据源");
    if (b.mode === "dyhub")
      check(
        authorized(owner, code),
        "该房间未获当前商家授权，已保留原房间。",
      );
    if(b.action==="switchRoom"){
      check(b.workspace===owner,"工作区已改变，请刷新。");
      const previous=(await c.query("SELECT * FROM sessions WHERE owner=$1 AND ended IS NULL FOR UPDATE",[owner])).rows[0];
      check(previous && previous.mode==="dyhub" && previous.id===uuid(b.session),"场次已变更，请刷新后重试。");
      if(previous.room===code) return;
      check(b.confirmSwitch===true,"请先确认结束原场次");
      check(!(await c.query("SELECT 1 FROM post_recordings WHERE session_id=$1 AND state='recording'",[previous.id])).rowCount,
        "请先停止并保存本场录音，再切换房间。");
      check(!(await c.query("SELECT 1 FROM desktop_replies WHERE session_id=$1 AND status='inflight'",[previous.id])).rowCount,
        "有正在发送的回复，请稍后再切换。");
      await c.query("UPDATE desktop_replies SET status='cancelled',updated=now() WHERE session_id=$1 AND status='queued'",[previous.id]);
      await c.query("UPDATE sessions SET ended=now(),auto_reply_mode='off' WHERE id=$1",[previous.id]);
      await record(c,previous,request,"end",{method:"switchRoom"});
    }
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
    case "setAutoReplies":
    case "sendReply": {
      check(
        s.mode === "dyhub" && authorized(owner, s.room),
        "仅支持本工作台绑定的采集场次",
      );
      if (b.action === "setAutoReplies") {
        check(b.workspace === undefined || b.workspace === owner, "工作区已改变，请刷新。");
        const mode = requestedMode(b);
        check(mode, "请选择 off、smart 或 auto 自动回复模式");
        await c.query("UPDATE sessions SET auto_reply_mode=$2 WHERE id=$1", [s.id, mode]);
        if(mode!==s.auto_reply_mode && (mode==="off" || s.auto_reply_mode==="auto")) await c.query(
          "UPDATE events SET payload=jsonb_set(payload,'{agentPublic,revoked}','true') WHERE session_id=$1 AND payload->'agentPublic'->>'policy'='answer-or-skip' AND payload->>'state' IN ('queued','running')",
          [s.id],
        );
        return;
      }
      const text = typeof b.text === "string" ? publicCurrency(b.text.trim()) : "";
      check([...text].length <= maxReplyLength, "整条回复最多280个字符");
      const parts = publicParts(text);
      check(parts.length > 0 && parts.every(fitsPublicReply), "请输入有效的公屏回复");
      check(
        desktop?.roomId === s.room &&
          desktop.sender &&
          Date.now() - deviceSeen < 8000,
        "请在采集助手登录副播账号并保持直播间打开",
      );
      const id = field(b.event, 160);
      check(
        (
          await c.query(
            `SELECT 1 FROM events WHERE session_id=$1 AND event_id=$2 AND ${audienceChat} AND source='dyhub'`,
            [s.id, id],
          )
        ).rowCount,
        "请选择本场真实弹幕",
      );
      const sent = await c.query(
        "INSERT INTO desktop_replies(session_id,event_id,mode,body) VALUES($1,$2,'manual',$3) ON CONFLICT(session_id,event_id) DO UPDATE SET status='queued',mode='manual',body=excluded.body,evidence=NULL,proof_key=NULL,minimum_mode='smart',created=clock_timestamp(),updated=clock_timestamp(),failure_reason=NULL,attempt_id=NULL WHERE desktop_replies.status IN ('failed','expired','cancelled')",
        [s.id, id, parts[0]],
      );
      check(sent.rowCount, "这条回复已进入发送流程，请查看发送状态");
      await c.query("UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2",
        [s.id,id,{manualReplyParts:parts,manualReplyPart:0}]);
      return;
    }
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
      await c.query(
        "UPDATE desktop_replies SET status=CASE WHEN status='queued' THEN 'cancelled' ELSE 'unknown' END,updated=now() WHERE session_id=$1 AND status IN ('queued','inflight')",
        [s.id],
      );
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
          `SELECT payload FROM events WHERE session_id=$1 AND event_id=$2 AND ${audienceChat} AND NOT answered FOR UPDATE`,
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
            !answer.blocked &&
            !["queued", "running"].includes(row.payload.state),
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
        `SELECT event_id,payload FROM events WHERE session_id=$1 AND ${audienceChat}
      AND (event_id=$2 OR ($3 AND NOT answered AND NOT coalesce((payload->>'ignored')::boolean,false)
      AND payload->>'group'=(SELECT payload->>'group' FROM events WHERE session_id=$1 AND event_id=$2 AND ${audienceChat}))) FOR UPDATE`,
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
          jsonb_build_object('answeredAt',CASE WHEN $1 THEN now() ELSE null END,'ignored',false,'answerSource','manual','hostAnswer',null) WHERE session_id=$2 AND event_id=$3`,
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
      `SELECT s.id,room,title,mode,stage,step,started,ended,auto_replies,s.auto_reply_mode AS "autoReplyMode",
 ((SELECT count(*) FROM events WHERE session_id=s.id AND kind='chat') -
  (SELECT count(*) FROM tide_legacy_staff(s.id)))::int AS chats
 FROM sessions s WHERE owner=$1
   AND (s.ended IS NULL OR EXISTS (SELECT 1 FROM review_archives a WHERE a.session_id=s.id))
 ORDER BY started DESC LIMIT 100`,
      [owner],
    )
  ).rows;
  const configured = await preferredRoom(c,owner);
  const current = b.view ? uuid(b.view) : sessions.find((x) => !x.ended)?.id;
  let events: pg.QueryResultRow[] = [];
  if (current) {
    check(
      sessions.some((x) => x.id === current),
      "无权查看该场次",
    );
    events = (
      await c.query(
        `WITH legacy AS MATERIALIZED (SELECT * FROM tide_legacy_staff($1)), recent AS (
          (SELECT e.*,NULL::text AS legacy_role FROM events e
           WHERE e.session_id=$1 AND e.kind<>'staff_chat' AND e.event_id NOT IN (SELECT event_id FROM legacy)
           ORDER BY e.seq DESC LIMIT 500)
          UNION ALL
          (SELECT staff.* FROM (
             (SELECT e.*,NULL::text AS legacy_role FROM events e WHERE e.session_id=$1 AND e.kind='staff_chat'
              ORDER BY e.seq DESC LIMIT 250)
             UNION ALL
             SELECT e.*,l.participant_role AS legacy_role FROM legacy l JOIN events e ON e.session_id=$1 AND e.event_id=l.event_id
           ) staff ORDER BY staff.seq DESC LIMIT 250)
         ) SELECT recent.event_id,recent.kind,recent.source,recent.occurred,recent.received,recent.answered,recent.payload,recent.seq,
           recent.legacy_role,r.status AS delivery,r.mode AS delivery_mode,r.body AS delivery_body,r.failure_reason AS delivery_reason
           FROM recent LEFT JOIN desktop_replies r USING(session_id,event_id) ORDER BY recent.seq`,
        [current],
      )
    ).rows.map(({legacy_role, ...row}) => row.kind === "staff_chat" || legacy_role
      ? displayStaffRow(row, legacy_role ?? row.payload.participantRole) : row);
  }
  const k = await knowledge(c, owner);
  const { items, version, options, allowed } = k;
  if (current && sessions.some((s) => s.id === current && !s.ended)) {
    // Live answers must follow corrections and expiry. Archive payloads stay historical.
    for (const event of events) {
      if (event.kind !== "chat") continue;
      let p = event.payload;
      if (p.dialogueVersion !== 3 && !event.answered && !p.ignored) {
        const { stage, online, speech } = p.context ?? {};
        const context = {
          stage,
          online,
          speech,
          ...(await viewerContext(
            c,
            current,
            p.viewer,
            p.content,
            event.occurred,
            event.received,
            event.seq,
            k,
          )),
        };
        const fresh = suggestion(k, p.content, context);
        const patch = {
          ...fresh,
          context,
          dialogueVersion: 3,
          version,
          baseKey: fresh.groupKey,
          group: event.event_id,
          state: "rules",
          job: null,
          voiceRoute: "规则建议",
          skipReason: "已按原始弹幕重新核对追问",
          priorUsage: p.usage ?? null,
          usage: null,
          choice: null,
          evidenceDraft: null,
        };
        const updated = await c.query(
          "UPDATE events SET payload=payload||$2::jsonb WHERE seq=$1 AND NOT answered AND NOT coalesce((payload->>'ignored')::boolean,false) AND (payload->>'dialogueVersion') IS DISTINCT FROM '3' RETURNING payload",
          [event.seq, patch],
        );
        if (updated.rowCount) event.payload = p = updated.rows[0].payload;
      }
      if (
        p.version !== version ||
        (p.adviceVersion !== version && p.intents?.some((t: string) => ["天气", "日出日落"].includes(t)))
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
            modelDraft:null,adviceVersion:null,agentAnswer:null,publicDecision:null,publicPlanLocked:null,publicReplyParts:null,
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
      const p = row.payload;
      const meal = options.merchant && !p.blocked ? partyMeal(p.content ?? "", items) : undefined;
      p.publicDraft = publicDraftFor([p.agentAnswer?.text, p.voiceRoute==="豆包撰写" ? p.brief : null, p.agentPublic?.basis, meal?.text, p.brief, p.reply, p.evidenceDraft]);
      if ((!p.agentAnswer || p.publicPlanLocked) && typeof p.publicReplyPart === "number" && Array.isArray(p.publicReplyParts))
        p.publicDraft = p.publicReplyParts[p.publicReplyPart] ?? p.publicDraft;
      if (!row.delivery && (p.publicDecision==="skip" ||
          (["queued","running"].includes(p.state) && !p.blocked && p.priority!=="P0"))) p.publicDraft="";
      if (!row.delivery && p.modelDraft && p.adviceVersion===version && p.publicDecision!=="skip")
        p.publicDraft=p.modelDraft;
      p.publicDraft = publicCurrency(p.publicDraft);
      if (row.delivery_body && (row.delivery_mode==="manual" || ["inflight","submitted","unknown"].includes(row.delivery)))
        p.publicDraft=row.delivery_body;
      if (row.delivery_mode==="auto" && ["failed","cancelled","expired"].includes(row.delivery) &&
          Array.isArray(p.publicReplyParts) && p.publicReplyParts.length)
        p.publicDraft=publicCurrency(p.publicReplyParts.slice(p.publicReplyPart ?? 0).join(""));
      if (row.delivery_mode==="manual" && Array.isArray(p.manualReplyParts)) {
        const cursor=p.manualReplyPart ?? 0;
        p.publicDraft=p.manualReplyParts.slice(cursor).join("");
      }
      if (
        row.payload.dialogueVersion >= 2 &&
        !row.payload.blocked &&
        (row.payload.priority !== "P3" || row.payload.scene === "问候")
      ) {
        row.payload.reply = addressViewer(
          row.payload.reply,
          row.payload.nickname,
          !!row.payload.context?.previous,
        );
        row.payload.brief = addressViewer(
          row.payload.brief,
          row.payload.nickname,
          !!row.payload.context?.previous,
        );
      }
      if (typeof p.brief === "string") p.brief = publicCurrency(p.brief);
      if (typeof p.reply === "string") p.reply = publicCurrency(p.reply);
      // Reconstruct an unsent legacy suggestion from the original bounded turn snapshot.
      // Never rewrite delivered messages or enqueue an old comment on a read.
      if (!row.delivery && !p.blocked && !p.ignored && !p.viewerRecall && p.viewer) {
        const recall = viewerRecall(p.content ?? "", p.context?.turns);
        if (recall) {
          p.publicDraft = p.brief = p.reply = publicCurrency(recall);
          p.publicDecision = undefined;
          p.reference = "本场该观众原话";
          p.status = "可直接答";
          p.missing = [];
          p.autoReplyHint = undefined;
          p.voiceRoute = "本场提问回顾";
        }
      }
      if (row.payload.avatarUrl !== undefined && !safeAvatarUrl(row.payload.avatarUrl)) delete row.payload.avatarUrl;
      row.payload.hasViewer = !!row.payload.viewer;
      delete row.payload.viewer;
      if (row.payload.context) delete row.payload.context.turns;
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
    access:"merchant",singleStore:process.env.TIDE_SINGLE_STORE==="1",
    connection: allowed ? publicConnection(owner,configured,sessions.some(x=>!x.ended && x.mode==="dyhub")) : null,
    liveASR:options.ai && allowed,
    liveSpeech: current && options.ai ? (await c.query("SELECT t.text,t.start_ms,t.end_ms,r.state AS recording_state,r.asr_live_state AS state FROM post_recordings r LEFT JOIN LATERAL (SELECT text,start_ms,end_ms FROM post_segments WHERE recording_id=r.id AND asr_revision='volc-live-v1' ORDER BY end_ms DESC LIMIT 1) t ON true WHERE r.owner=$1 AND r.session_id=$2 AND r.clock->>'liveASR'='true' ORDER BY r.created_at DESC LIMIT 1",[owner,current])).rows[0] : undefined,
    senderReady:
      !!desktop?.sender &&
      desktop.roomId === configured &&
      Date.now() - deviceSeen < 8000,
    plan:
      (
        await c.query(
          `SELECT p.draft || jsonb_build_object('revision',p.revision,'source',CASE WHEN p.source IS NULL THEN p.draft->'source' ELSE jsonb_build_object(
    'id',s.id,'room',s.room,'mode',s.mode,'title',s.title,'started',s.started,
    'reviewable',EXISTS (SELECT 1 FROM review_archives a WHERE a.session_id=s.id)) END) AS plan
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
    configured, authorizedRooms:roomChoices(owner),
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
    check(
      key || b.action === "open" || b.action === "joinWorkspace" || b.action === "desktopLogin",
      "请重新加载工作区",
    );
    const token =
      (["joinWorkspace","desktopLogin"].includes(String(b.action)) ? undefined : key) ??
      randomBytes(32).toString("hex");
    const digest = createHash("sha256").update(token).digest("hex");
    const result = await transaction(async (c) => {
      const exclusive=process.env.TIDE_SINGLE_STORE==="1";
      const merchant=singleStore();
      if(b.action==="desktopLogin"){
        const ticket=field(b.code,48);
        check(merchant && /^[0-9a-f]{48}$/.test(ticket),"登录链接无效");
        const receipt=await deviceRequest("/desktop-login/"+merchant.room,{code:ticket});
        check(receipt?.ok===true,"登录链接已使用或过期，请在采集助手重新打开工作台");
        await c.query("INSERT INTO workspace_devices(owner,digest) VALUES($1,$2)",[merchant.owner,digest]);
        return {data:{joined:true}};
      }
      if (b.action === "joinWorkspace") {
        const code = field(b.code, 24);
        check(/^[a-f0-9]{24}$/.test(code), "加入码格式错误");
        const invite = (
          await c.query(
            "DELETE FROM workspace_invites WHERE digest=$1 AND expires>now() RETURNING owner",
            [createHash("sha256").update(code).digest("hex")],
          )
        ).rows[0];
        check(invite && bindings().has(invite.owner) && (!exclusive || merchant?.owner===invite.owner), "加入码无效或已使用");
        await c.query(
          "INSERT INTO workspace_devices(owner,digest) VALUES($1,$2)",
          [invite.owner, digest],
        );
        return { data: { joined: true } };
      }
      if(exclusive && !key && b.action==="open") return {data:lockedDesk()};
      if (!key)
        await c.query("INSERT INTO spaces(digest) VALUES($1)", [digest]);
      const space = (await c.query(ownerByDigest + " FOR UPDATE", [digest]))
        .rows[0];
      if(exclusive && (!merchant || space?.id!==merchant.owner)){
        if(b.action==="open" || b.action==="read") return {data:lockedDesk()};
        throw new Denied("请先登录本商家后台");
      }
      check(space, "工作区无效，请重新打开页面");
      const owner = space.id;
      if (b.action === "participantRoles") {
        const ids = b.eventIds;
        check(Array.isArray(ids) && ids.length >= 1 && ids.length <= 500 &&
          ids.every(id => typeof id === "string" && id.trim() && id.length <= 160 && !id.includes("\0")), "请提供 1 至 500 个事件标识");
        const roles = await participantRoles(c, owner, uuid(b.session), ids);
        if (!roles) throw new Denied("无权读取该场次");
        return { data: { roles } };
      }
      if (b.action === "participantSettings" || b.action === "saveParticipantSettings") {
        const room = await preferredRoom(c, owner);
        if (!room) throw new Denied("请从已绑定直播间的商家工作台设置发言身份");
        if (b.action === "saveParticipantSettings") {
          if (b.workspace !== owner || b.room !== room) throw new Denied("工作区或直播间已变更，请重新打开设置");
          check(typeof b.hostNickname === "string" && typeof b.assistantNickname === "string", "请核对主播和副播昵称");
          const host = field(b.hostNickname, 64, false), assistant = field(b.assistantNickname, 64, false);
          check(!/[\u0000-\u001f\u007f]/.test(host + assistant) && (!host || host !== assistant), "两个角色请使用不同的单行昵称");
          const revision = b.revision === null ? null : uuid(b.revision);
          const saved = await saveParticipantSettings(c, owner, room, host, assistant, revision, uuid(b.request));
          check(saved, "身份设置已被更新，请重新读取后保存");
        }
        return { data: { workspace: owner, room, ...await participantSettings(c, owner, room) } };
      }
      if(b.action==="connectionStatus"){
        const configured=await preferredRoom(c,owner);
        const active=(await c.query("SELECT id, mode FROM sessions WHERE owner=$1 AND ended IS NULL",[owner])).rows[0];
        const connection=publicConnection(owner,configured,active?.mode==="dyhub");
        return {data:{connection,configured,activeSession:active?.id??null,senderReady:connection.sender}};
      }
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
          "SELECT 1 FROM review_archives a JOIN sessions s ON s.id=a.session_id WHERE s.owner=$1 AND s.id=$2",
          [owner, id],
        );
        check(archive.rowCount, "只能复盘本工作区录满 5 分钟并已结束的场次");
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
      if (b.action === "inviteWorkspace") {
        check(bindings().has(owner), "只能从已绑定的商家工作台生成加入码");
        const code = randomBytes(12).toString("hex");
        await c.query(
          "INSERT INTO workspace_invites(owner,digest,expires) VALUES($1,$2,now()+interval '5 minutes') ON CONFLICT(owner) DO UPDATE SET digest=excluded.digest,expires=excluded.expires",
          [owner, createHash("sha256").update(code).digest("hex")],
        );
        return { data: { code } };
      }
      if (b.action === "pair") {
        const code = room(b.room);
        check(authorized(owner, code), "请在已绑定房间的工作区生成配对码");
        return { data: await pairDesktop(bindings().get(owner)!.room) };
      }
      if (b.action === "probe") {
        const code = room(b.room);
        return { data: { authorized: authorized(owner, code), room: code } };
      }
      const summary = ["open", "read"].includes(String(b.action)) ? undefined : await mutate(c, owner, b, replay);
      const data = await snapshot(c, owner, b);
      if ((b.action === "end" || b.action === "switchRoom") && b.session) {
        const result = await c.query(
          `SELECT EXISTS (SELECT 1 FROM review_archives a WHERE a.session_id=s.id) AS archived
           FROM sessions s WHERE s.id=$1 AND s.owner=$2 AND s.ended IS NOT NULL`,
          [uuid(b.session), owner],
        );
        if (result.rows[0]) return { data: { ...data, endedReview: result.rows[0] } };
      }
      return { data: b.action === "librarySave" ? { ...data, libraryResult:summary } : data };
    });
    if ((!key && process.env.TIDE_SINGLE_STORE!=="1") || b.action === "joinWorkspace" || b.action==="desktopLogin")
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
      .writeHead(e instanceof Denied ? 403 : userError ? 400 : 503, { "Content-Type": "application/json" })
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
      "SELECT spaces.ai_enabled,knowledge.spec,sessions.auto_reply_mode,desktop_replies.minimum_mode,desktop_replies.proof_key,desktop_replies.failure_reason,desktop_replies.echo_started_at,desktop_replies.echo_check_at,workspace_devices.digest,participant_settings.revision FROM sessions,next_plans,spaces,knowledge,desktop_replies,workspace_devices,participant_settings,review_archives LIMIT 0",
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
  let dispatchBusy = false;
  async function tickDesktop() {
    try {
      desktop = (await deviceRequest("/readyz"))?.device;
      if(desktop && process.env.TIDE_SINGLE_STORE==="1" && !desktop.version) {desktop.sender=false; if(desktop.connected) desktop.reason="legacy";}
      deviceSeen = Date.now();
      const bind = [...approved.values()].find(
        (b) => b.room === (desktop?.anchor??desktop?.roomId),
      );
      if (
        !bind ||
        !desktop ||
        !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(desktop.boot)
      )
        return;
      const { boot, run, sender } = desktop;
      const s = await transaction(async (c) => {
        await c.query("SELECT id FROM spaces WHERE id=$1 FOR UPDATE", [
          bind.owner,
        ]);
        let session = (
          await c.query(
            "SELECT * FROM sessions WHERE owner=$1 AND ended IS NULL",
            [bind.owner],
          )
        ).rows[0];
        const first = await c.query(
          "INSERT INTO requests(owner,id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [bind.owner, boot],
        );
        if (first.rowCount && !session) {
          session = (
            await c.query(
              "INSERT INTO sessions(owner,room,title,mode,request_id) VALUES($1,$2,'采集助手直播','dyhub',$3) RETURNING *",
              [bind.owner, (await preferredRoom(c,bind.owner)) ?? bind.room, boot],
            )
          ).rows[0];
          await record(c, session, boot, "start", { method: "desktop" });
        }
        return session;
      });
      if (
        !sender ||
        !run ||
        dispatchBusy ||
        s?.mode !== "dyhub" ||
        s.room !== desktop.roomId || !authorized(bind.owner,s.room)
      )
        return;
      dispatchBusy = true;
      void (async () => {
        try {
          const job = await transaction((c) => claim(c, s));
          if (!job) return;
          const result = await deviceRequest("/reply/" + s.room, {
            id: job.attempt_id,
            text: job.body,
            run,
          });
          const state = ["submitted", "unknown", "failed"].includes(
            result?.state,
          )
            ? result.state
            : "unknown";
          await transaction(c => finishReplyAttempt(c, s.id, job.id, job.attempt_id, state,
            result?.reason ?? (state === "unknown" ? "receipt_missing" : null)));
        } catch {
          console.error("desktop: dispatch interrupted");
        } finally {
          dispatchBusy = false;
        }
      })();
    } catch {
      console.error("desktop: device state unavailable");
    }
  }
  const refresh = async () => {
    try {
      await tickDesktop();
      await transaction(settleReplyEchoes);
      await db.query(
        "UPDATE desktop_replies SET status='unknown',updated=now() WHERE status='inflight' AND updated<now()-interval '15 seconds'",
      );
      await db.query(
        "UPDATE desktop_replies SET status='expired',updated=now() WHERE status='queued' AND created<now()-interval '45 seconds'",
      );
      const sessions = await db.query(
        "SELECT * FROM sessions WHERE owner=ANY($1::uuid[]) AND mode='dyhub' AND ended IS NULL",
        [Array.from(approved.keys())],
      );
      const current = sessions.rows.filter(
        (s) => roomChoices(s.owner,approved).includes(s.room),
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
      // The private relay contract keeps the original pairing valid even after a move.
      // Reconcile on every refresh, including after either process restarts.
      if(approved.size===1 && typeof target==="object" && typeof target.managed==="string"){
        const home=[...approved.values()][0];
        const desired=current[0]?.room ?? await preferredRoom(db,home.owner);
        if(desired && desktop?.anchor===home.room && desktop.roomId!==desired){
          const moved=await deviceRequest("/sync-room/"+home.room+"/"+desired,{});
          if(!moved?.ok)return;
        }
      }
      for (const s of current) {
        if (active.has(s.id)) continue;
        const binding = approved.get(s.owner)!;
        const owner = binding.owner;
        const roomId = s.room === binding.room ? binding.roomId : s.room;
        let eventWrites = Promise.resolve();
        const write = (event: TideEvent) => {
          if (Date.parse(event.timestamp) < s.started.getTime() - 1000) return;
          eventWrites = eventWrites.then(() => transaction(async (c) => {
            const valid = await c.query(
              "SELECT * FROM sessions WHERE id=$1 AND owner=$2 AND ended IS NULL FOR UPDATE",
              [s.id, owner],
            );
            if (valid.rowCount) await persist(c, valid.rows[0], event);
          })).catch(() =>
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
          s.room === binding.room ? binding : { assistantUserId: binding.assistantUserId },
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
