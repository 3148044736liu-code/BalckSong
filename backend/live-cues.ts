import { createServer, type IncomingMessage } from "node:http";
import { createHash } from "node:crypto";
import { db, knowledge } from "./workspace.ts";
import { singleStore } from "./bindings.ts";
import { ownerByDigest } from "./desktop.ts";
import { conditions, type Weather } from "./local-guide.ts";
import { completeJSON } from "./postlive/model.ts";
import { ensure, Fault, uuid, integer } from "./postlive/domain.ts";

type Topic = { id: string; label: string; line: string; next: string[] };
type Product = {
  id: string;
  name: string;
  category: string;
  price: string | null;
  valid: boolean;
  spec?: { link?: number; provisional?: boolean };
};
export function topics(
  options: { common: boolean; merchant: boolean; voiceUnit?: string },
  items: Product[],
  weather?: Weather,
  now = Date.now(),
): Topic[] {
  const result: Topic[] = [];
  if (options.common) {
    const forecast = conditions("今天天气", weather, now);
    if (forecast.status === "可直接答")
      result.push({
        id: "weather",
        label: "今天怎么逛",
        line:
          forecast.text +
          (/可能下雨|室内/.test(forecast.text)
            ? "要是赶上下雨，你们想听村里的故事，还是聊聊本地菜？"
            : "你们来海边是更想拍照，还是慢慢逛？"),
        next: [
          "喜欢拍照的朋友，你更想拍海面，还是拍村里的小巷？",
          "要是只留半天给海边，你会把哪一段时间空出来？",
          "想知道今天几点日落的，可以在弹幕里问我。",
        ],
      });
    result.push({
      id: "market",
      label: "渔村鱼市",
      line: "来荣山寮逛鱼市，你们会先看今天有什么鱼，还是先问渔船什么时候回来？",
      next: [
        "咱们这儿的沙滩鱼市跟着渔船走，想专程来买鱼，出门前记得看看村里的最新通知。",
        "有人分得清赶海和赶鱼市吗？赶鱼市是等船买鱼，赶海看的是退潮后开放的滩涂。",
        "要是镜头能带你凑近看一种海鲜，你会选哪一种？",
      ],
    });
  }
  const product =
    options.merchant &&
    items
      .filter(
        (p) =>
          p.valid &&
          !p.spec?.provisional &&
          Number.isInteger(p.spec?.link) &&
          ["商品", "套餐"].includes(p.category),
      )
      .sort((a, b) => a.spec!.link! - b.spec!.link!)[0];
  if (product) {
    const name = product.name,
      link = product.spec!.link;
    const price =
      product.price != null && /^\d+(\.\d{1,2})?$/.test(String(product.price))
        ? "，价格是" + Number(product.price) + (options.voiceUnit ?? "元")
        : "";
    result.push({
      id: "menu-" + product.id,
      label: "本店菜单",
      line: `刚进来的朋友，咱们从${link}号的${name}聊起。你们选菜先看人数，还是先看口味？`,
      next: [
        `咱们说的是${link}号${name}${price}。你们打算几位一起来？`,
        "喜欢什么口味可以打在弹幕里，我按你们的偏好讲。",
        "想和别的套餐比一比，也可以告诉我是几号，我帮你看差别。",
      ],
    });
  }
  result.push(
    {
      id: "camera",
      label: "镜头互动",
      line: "如果现在把镜头交给你，你最想让我带你看哪一处？",
      next: [
        "喜欢看细节的朋友，想让我把镜头拉近一点吗？",
        "刚进来的朋友也可以点个方向，我看看大家最想看哪里。",
        "你们更喜欢边走边看，还是停在一个地方听我慢慢讲？",
      ],
    },
    {
      id: "visit",
      label: "出游偏好",
      line: "出来玩，你是先把行程排好，还是走到哪里算哪里？",
      next: [
        "如果只留半天，你会留给吃饭、拍照，还是散步？",
        "是打算和朋友来，还是带家人一起来？你们说说，我按这个方向聊。",
        "说到旅行习惯，你每次出门一定会带什么？",
      ],
    },
  );
  return result;
}

const prompt =
  '你是直播提词导演。判断一段主播原话。严格使用整数编号。例：匹配第2话题时返回 {"reply":0,"topic":2,"next":[1,3]}，无匹配时返回 {"reply":0,"topic":0,"next":[]}。reply/ topic 是给定问题/话题的1起编号，0表示无。优先识别主播已经开始具体回应哪条观众问题，回答部分条件也算开始；只念问题、泛泛致谢、说稍后回答、相关闲聊都不算。不能因同有关键词就当作回应。否则判断主播是否已讲出或改述某个开场或续句。若匹配话题，选两条适合紧接着说且与原话不重复的next编号。无需写新句子。拿不准返回0。';
type Speech = { id: string; text: string; start: number; end: number };
type Question = { event_id: string; content: string; at: number };
export async function interpret(
  s: Speech,
  deck: Topic[],
  qs: Question[],
  invoke = completeJSON,
) {
  const normalize = (s: string) => s.replace(/[\p{P}\p{Z}]/gu, "").trim();
  const questions = qs.filter((q) => q.at <= s.start);
  const response = await invoke(
    prompt,
    {
      text: s.text,
      questions: questions.map((q, i) => ({
        id: i + 1,
        text: q.content.slice(0, 180),
      })),
      topics: deck.map((t, i) => ({
        id: i + 1,
        line: t.line,
        next: t.next.map((line, j) => ({ id: j + 1, line })),
      })),
    },
    fetch,
    AbortSignal.timeout(10000),
  );
  const v = response.value as {
    reply?: number;
    topic?: number;
    next?: unknown[];
  } | null;
  const n = (value: unknown) =>
    typeof value === "number" && Number.isInteger(value) ? value - 1 : -1;
  const q = questions[n(v?.reply)];
  const clauses = s.text
    .trim()
    .split(/[。！？!?]/u)
    .filter(Boolean);
  const questionOnly = /[？?]$/.test(s.text.trim()) && clauses.length <= 1;
  if (
    q &&
    !questionOnly &&
    !normalize(q.content).includes(normalize(s.text)) &&
    !/稍后告诉你|我去问一下|等我查一下/.test(s.text)
  )
    return { at: s.start, reply: q.event_id };
  const t = deck[n(v?.topic)];
  if (t && Array.isArray(v?.next)) {
    const next = [
      ...new Set(
        v.next
          .map((k) =>
            typeof k === "string" && t.next.includes(k) ? k : t.next[n(k)],
          )
          .filter(Boolean),
      ),
    ].slice(0, 2);
    if (next.length === 2) return { at: s.start, topic: t.id, next };
  }
  return { at: s.start };
}
const memo = new Map<
  string,
  { until: number; result: ReturnType<typeof interpret> }
>();
function decision(
  owner: string,
  s: Speech,
  deck: Topic[],
  version: string,
  questions: Question[],
) {
  const applicable = questions.filter((q) => q.at <= s.start);
  const key = [owner, s.id, version, ...applicable.map((q) => q.event_id)].join(
    "/",
  );
  for (const [k, v] of memo) if (v.until <= Date.now()) memo.delete(k);
  let hit = memo.get(key);
  if (!hit) {
    const result = interpret(s, deck, applicable).catch(() => {
      console.warn("live-cues: model unavailable");
      return { at: s.start };
    });
    hit = { until: Date.now() + 120000, result };
    memo.set(key, hit);
  }
  return hit.result;
}
async function read(req: IncomingMessage) {
  ensure(
    req.method === "POST" && req.url === "/live-cues",
    "METHOD",
    "请求无效",
    405,
  );
  ensure(
    req.headers["x-tide"] === "1" &&
      req.headers["sec-fetch-site"] !== "cross-site" &&
      (!req.headers.origin ||
        req.headers.origin ===
          (process.env.TIDE_ORIGIN ?? "https://himice.net")),
    "ORIGIN",
    "来源无效",
    403,
  );
  const token = req.headers.cookie?.match(
    /(?:^|; *)tide_space=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
  ensure(token, "AUTH", "请进入商家工作区", 401);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    ensure(size <= 1024, "SIZE", "请求过大", 413);
    chunks.push(chunk);
  }
  let b;
  try {
    b = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new Fault(400, "BODY", "请求格式无效");
  }
  const session = uuid(b?.session);
  ensure(b.action === "deck" || b.action === "speech", "ACTION", "请求无效");
  const client = await db.connect();
  let owner: string,
    started: number,
    deck: Topic[],
    speech: Speech[] = [],
    questions: Question[] = [];
  try {
    const space = (
      await client.query(ownerByDigest, [
        createHash("sha256").update(token).digest("hex"),
      ])
    ).rows[0];
    ensure(space, "AUTH", "工作区无效", 401);
    owner = space.id;
    ensure(process.env.TIDE_SINGLE_STORE !== "1" || singleStore()?.owner === owner, "MERCHANT", "请先登录本商家后台", 403);
    const live = (
      await client.query(
        "SELECT started FROM sessions WHERE id=$1 AND owner=$2 AND ended IS NULL",
        [session, owner],
      )
    ).rows[0];
    ensure(live, "SESSION", "场次已结束或不可访问", 404);
    started = live.started.getTime();
    const k = await knowledge(client, owner);
    deck = topics(k.options, k.items, k.weather);
    if (b.action === "deck") {
      const last = (
        await client.query(
          "SELECT received FROM events WHERE session_id=$1 AND kind='chat' ORDER BY received DESC LIMIT 1",
          [session],
        )
      ).rows[0];
      return {
        deck,
        now: Date.now(),
        lastChat: (last?.received ?? live.started).getTime(),
      };
    }
    if (!k.options.ai) return { signals: [] };
    const after = integer(b.after, 0, 2147483647),
      end = integer(b.end, 1, 2147483647);
    const floor = Math.max(after, Date.now() - started - 90000);
    speech = (
      await client.query(
        `SELECT t.id,t.text,t.start_ms::int AS start,t.end_ms::int AS end FROM post_segments t JOIN post_recordings r ON r.id=t.recording_id AND r.session_id=t.session_id AND r.owner=t.owner WHERE t.owner=$1 AND t.session_id=$2 AND r.clock->>'hostTrack'='true' AND r.clock->>'liveASR'='true' AND t.asr_revision='volc-live-v1' AND t.quality->>'speaker'='host_track' AND (t.quality->>'uncertaintyMs')::int<=2000 AND t.end_ms>$3 AND t.end_ms<=$4 ORDER BY t.end_ms LIMIT 4`,
        [owner, session, floor, end],
      )
    ).rows;
    if (!speech.length) return { signals: [], cursor: end };
    questions = (
      await client.query(
        `SELECT event_id,payload->>'content' AS content,(extract(epoch from(received-$2::timestamptz))*1000)::float8 AS at FROM events WHERE session_id=$1 AND kind='chat' AND received BETWEEN $2::timestamptz+($3::int-90000)*interval '1ms' AND $2::timestamptz+$4::int*interval '1ms' AND NOT coalesce((payload->>'ignored')::boolean,false) AND NOT coalesce((payload->>'blocked')::boolean,false) AND coalesce(payload->>'intent','') NOT IN ('互动','问候') ORDER BY received DESC LIMIT 24`,
        [session, live.started, speech[0].start, speech.at(-1)!.start],
      )
    ).rows;
  } finally {
    client.release();
  }
  const version = createHash("sha256")
    .update(JSON.stringify(deck))
    .digest("hex")
    .slice(0, 16);
  const signals = await Promise.all(
    speech.map((s) => decision(owner, s, deck, version, questions)),
  );
  return { signals, cursor: speech.at(-1)!.end };
}
export function cueServer() {
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      res.end(JSON.stringify(await read(req)));
    } catch (e) {
      if (!(e instanceof Fault))
        console.error(
          "live-cues: request failed",
          e instanceof Error ? e.name : "error",
        );
      res
        .writeHead(e instanceof Fault ? e.status : 503)
        .end(
          JSON.stringify({
            error: e instanceof Fault ? e.message : "提词暂时不可用",
          }),
        );
    }
  });
}
if (import.meta.main) cueServer().listen({ fd: 3 });
