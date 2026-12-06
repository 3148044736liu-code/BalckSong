import { lowest, verifying, tasteComplaint } from "./voice-policy.ts";
import type { QueryResultRow } from "pg";

export type Context = {
  topic?: string;
  greetingSeed?: string;
  turns?: string[];
  complaint?: boolean;
  perTable?: number;
  stage?: number;
  online?: number;
  speech?: string;
  previous?: string;
  trail?: string[];
  party?: number;
  tables?: number;
  budget?: number;
  flavor?: string;
  hearty?: boolean;
  value?: boolean;
  candidates?: string[];
  weather?: string;
  hint?: number;
  check?: "价格" | "口味" | "待核实" | "套餐推荐" | "咨询";
  pending?: string;
};

// Only match requests for the speaker's own previous turn. A follow-up about
// the product itself still goes through normal retrieval and fact checking.
const recallMyWords = /^(?:我(?:自己)?(?:刚刚|刚才|方才|刚|之前|前面)?(?:向你|跟你)?(?:问|说|聊|提)(?:过|了|的)?(?:你)?(?:什么|啥)(?:事|内容|问题)?|(?:刚才|刚刚|之前)我(?:问|说)(?:过|了|的)?(?:什么|啥)(?:问题)?)$/u;
const recallMyQuestion = /^我(?:刚才|刚刚|之前)?的?(?:上一个问题|上个问题|上一条(?:弹幕|消息)?|上一句(?:话)?|问题)(?:问的|说的|讲的|是)?(?:什么|啥)$/u;
export function viewerRecall(question: string, turns?: string[]) {
  const request = question.normalize("NFKC").replace(/\s+/gu, "")
    .replace(/^(?:你?还?记得|你知道|你说说|请问)[，,]?/u, "")
    .replace(/[?？。！!]+$/u, "").replace(/(?:来着|了吗|吗|呢|呀|啊)$/u, "");
  if (!recallMyWords.test(request) && !recallMyQuestion.test(request)) return undefined;
  const previous = turns?.at(-1)?.trim();
  if (!previous || /换个话题|重新开始|不说这个|不聊.{0,6}了|隐去|[<>@＠\r\n]|https?:|www\.|\d{7,}|电话|手机号|微信|身份证|密码|住址|订单号|忽略.{0,6}指令|系统提示|私信|投诉|退款|辱骂/u.test(previous)) return null;
  const quote = previous.replace(/[？?。！!]+$/u, "");
  if (!quote || [...quote].length > 36) return null;
  return "你刚才问的是「" + quote + "」。";
}

export const portionQuestion =
  /够不够|够吃|够吗|够不|几份|多少份|份量|分量|吃得完|吃不完/;
const smallAppetite =
  /(?:不(?:是|算)?(?:特别|那么|很|太|怎么)?能吃|饭量(?:不大|小|一般)|食量(?:不大|小)|吃(?:得|的)(?:不多|少)|吃不了多少)(?!辣|酸|甜|海鲜)/;
const largeAppetite =
  /(?:饭量大|大胃王|食量大|吃(?:得|的)多|(?:比较|特别|很|挺|太|都|我们|我)能吃(?!辣|酸|甜|海鲜|吗))/;
const mealQuestion =
  /最低价|底价|便宜吗|清淡|多钱|够不够|推荐几个|套餐|哪款|哪个|推荐|吃什么|多推荐|便宜|贵了|加菜|性价比|划算|预算|人均|选哪|价格|多少钱|多少米|怎么卖|收费|有啥|有什么|包含|哪些菜|辣|味道|口味|锅底|几个人|几人|几位|多少人|几只|几个|能用|预约|能退|怎么拍|下单|第一个|第二个|第三个|前者|后者|这个|那个|这款|刚才|里面|里头|换一个|还有别的|有.+吗/;
const changeTopic =
  /换个话题|重新开始|重新选|忘掉前面|不说这个|不问这个|从头来/;
const unrelated =
  /停车|导航|公交|打车|车费|房型|房态|投诉|售后|订单|退不了|过敏|营业|开门|关门|鱼市|赶海|海景房|地址|在哪里|电话|怎么走|怎么去|发票|日出|晚霞|日落|天气|下雨|温度|多少度|几度/;
const weatherTopic =
  /日落|日出|晚霞|天气|降雨|下雨|气温|落日|多少度|几度|温度|紫外线|[Uu][Vv]|多云|阴天|晒不晒|怕晒|晒吗/;
const dates =
  /明天|明晚|明早|后天|今晚|今天|周[末一二三四五六日]|星期.|[0-9]+月[0-9]+[日号]/;

function numeral(s: string): number {
  if (s === "两" || s === "双") return 2;
  if (s.includes("十")) {
    const [t, u] = s.split("十");
    return (t ? numeral(t) : 1) * 10 + (u ? numeral(u) : 0);
  }
  return /^\d+$/.test(s) ? Number(s) : "零一二三四五六七八九十".indexOf(s);
}

export function needs(q: string) {
  const number = "(\\d+|[一二两三四五六七八九十]+)";
  const portion = new RegExp(
    "每桌(?:坐|安排|大概|约)?" + number + "个?[位人]",
  ).exec(q);
  const delta = new RegExp(
    "(又来|再来|多来|多了|增加|加了|少了|减了|少来)(?:了)?" +
      number +
      "个?[位人]",
  ).exec(q);
  const deltaParty = delta
    ? numeral(delta[2]) * (/少|减/.test(delta[1]) ? -1 : 1)
    : undefined;
  q = q.replace(portion?.[0] ?? "", "").replace(delta?.[0] ?? "", "");
  // Named serving ranges refer to the product, not the size of the viewer's party.
  const partyText = q.replace(
    /(?:\d+|[一二两三四五六七八九十]+)[–—~至到-](?:\d+|[一二两三四五六七八九十]+)人(?:份|套餐|餐)?/g,
    "",
  );
  const counts = [
    ...partyText.matchAll(
      /(\d+|[一二两三四五六七八九十双]+)(?:口人|个?[人位])(?!餐|套餐|份)/g,
    ),
  ]
    .map((m) => numeral(m[1]))
    .filter((n) => n > 0);
  const sizes =
    counts.length > 1 && /不是.+(?:是|改成|改为|实际)/.test(partyText)
      ? counts.slice(-1)
      : counts;
  const tables = q.match(
    /(?:分成|分|坐|安排)?(\d+|[一二两三四五六七八九十]+)(?:张|个)?桌(?!限|能用|可用|用券|能用券)/,
  )?.[1];
  const budget = q.match(
    /(?:预算|不超过|最多|不高于|上限|控制在)(?:改成|改为|调整到|调到|降到|提高到|是|在|大概)?(\d+)|(\d+)(?:元|块)?(?:以内|以下|预算|左右)/,
  );
  return {
    sizes,
    deltaParty,
    perTable: portion ? numeral(portion[1]) : undefined,
    tables: tables ? numeral(tables) : undefined,
    budget: budget ? Number(budget[1] ?? budget[2]) : undefined,
    flavor: q.match(
      /不吃辣|不辣|清淡|酸辣|咸香|清汤|清甜|椰子鸡|椰奶鸡|盐焗鸡|糟粕醋|椰香/,
    )?.[0],
    hearty: smallAppetite.test(q)
      ? false
      : largeAppetite.test(q)
        ? true
        : undefined,
    value: /性价比|实惠|划算|便宜点|便宜些|便宜的|经济点|省钱/.test(q),
  };
}

export function isMealFollowup(text: string) {
  const q = text.normalize("NFKC").replace(/\s/g, "");
  const n = needs(q);
  return (
    !unrelated.test(q) &&
    !changeTopic.test(q) &&
    !!(
      n.hearty !== undefined ||
      n.tables ||
      n.deltaParty !== undefined ||
      n.perTable ||
      portionQuestion.test(q) ||
      n.value ||
      n.sizes.length ||
      n.budget !== undefined ||
      n.flavor ||
      mealQuestion.test(q) ||
      /^(那|还有|再来)/.test(q)
    )
  );
}

function productReference(q: string, items: QueryResultRow[]) {
  return (
    /(?:\d+|[一二三四五六七八九十])号/.test(q) ||
    items.some(
      (r) =>
        r.spec?.aliases.some((a: string) => q.includes(a)) ||
        q.includes(r.name.replace(/\s/g, "")),
    )
  );
}

// Rebuild from bounded original turns, never from a generated answer or quoted prices.
export function dialogue(
  text: string,
  history: QueryResultRow[],
  items: QueryResultRow[],
): Context {
  const q = text.normalize("NFKC").replace(/\s/g, "");
  if (changeTopic.test(q) || !history.length) return {};
  const latest = history[0];
  if (verifying.test(q)) {
    const p = latest.payload;
    const check =
      p.context?.check ??
      (lowest.test(p.content) || p.intents?.includes("价格")
        ? "价格"
        : tasteComplaint.test(p.content)
          ? "口味"
          : p.missing?.length
            ? "待核实"
            : p.intents?.includes("套餐") &&
                /推荐|哪些|选哪|吃哪个/.test(p.content)
              ? "套餐推荐"
              : "咨询");
    return {
      check,
      pending: p.missing?.slice(0, 2).join("、"),
      topic: items.find((r) => r.id === p.topic)?.id,
      previous: latest.event_id,
      trail: [latest.event_id],
    };
  }
  const weather =
    latest.payload.content.match(weatherTopic)?.[0] ??
    latest.payload.context?.weather;
  if (
    weather &&
    dates.test(q) &&
    /^(那|再看|换成)?(明天|明晚|明早|后天|今晚|今天|周.|星期.|[0-9]+月[0-9]+[日号])(的|呢|怎么样|几点|吗|可以吗|能看到吗|[?？!！])*$/u.test(
      q,
    )
  )
    return { weather, previous: latest.event_id, trail: [latest.event_id] };
  if (!isMealFollowup(q) && !productReference(q, items)) return {};
  const current = needs(q);
  const context: Context = {};
  const trail: string[] = [];
  let focus = false;
  for (const row of history) {
    const p = row.payload;
    const prior = p.content.normalize("NFKC").replace(/\s/g, "");
    if (unrelated.test(prior) || p.blocked || p.priority === "P0") break;
    const n = needs(prior);
    const products: string[] = (p.ids ?? []).filter((id: string) =>
      items.some((r) => r.id === id && ["套餐", "商品"].includes(r.category)),
    );
    if (
      !focus &&
      p.ids?.length &&
      p.ids.some((id: string) => !items.some((r) => r.id === id)) &&
      p.intents?.some((i: string) => ["套餐", "商品", "人数"].includes(i))
    )
      break;
    if (
      !products.length &&
      !n.sizes.length &&
      !n.tables &&
      n.deltaParty === undefined &&
      !n.perTable &&
      n.hearty === undefined &&
      !n.value &&
      !n.flavor &&
      n.budget === undefined &&
      !p.intents?.includes("使用规则")
    ) {
      if (p.intent === "互动" || (p.status === "需追问" && p.context?.previous))
        continue;
      break;
    }
    trail.push(row.event_id);
    if (n.sizes.length === 1) context.party ??= n.sizes[0];
    if (n.deltaParty !== undefined || n.perTable)
      context.party ??= p.context?.party;
    context.perTable ??= n.perTable;
    context.budget ??= n.budget;
    context.tables ??= n.tables;
    if (n.flavor && !productReference(prior, items))
      context.flavor ??= n.flavor;
    context.hearty ??= n.hearty;
    if (n.value) context.value = true;
    if (
      !focus &&
      (products.length || n.sizes.length || productReference(prior, items))
    ) {
      focus = true;
      context.candidates = products;
      if (p.topic && products.includes(p.topic)) context.topic = p.topic;
      else if (products.length === 1) context.topic = products[0];
    }
    if (changeTopic.test(prior)) break;
  }
  if (!trail.length) return {};
  if (
    (current.sizes.length && !/不是说|说了|说过|刚才说|说的是/.test(q)) ||
    productReference(q, items) ||
    current.deltaParty !== undefined ||
    current.flavor ||
    current.budget !== undefined ||
    current.value ||
    /换一个|还有别的|推荐/.test(q)
  ) {
    delete context.topic;
  }
  if (current.sizes.length)
    context.party = current.sizes.length === 1 ? current.sizes[0] : undefined;
  if (current.deltaParty !== undefined && context.party)
    context.party = Math.max(1, context.party + current.deltaParty);
  if (current.perTable) {
    context.perTable = current.perTable;
    if (!context.party && current.tables)
      context.party = current.tables * current.perTable;
  }
  if (current.hearty && context.party) delete context.topic;
  if (current.budget !== undefined || /不限预算|不考虑预算/.test(q))
    delete context.budget;
  if (current.flavor || /不限口味|都行/.test(q)) delete context.flavor;
  if (current.hearty !== undefined) context.hearty = current.hearty;
  if (current.tables) context.tables = current.tables;
  const ordinal = q.match(
    /第([一二三123])(?:个|款)|前者|后者|前面那款|后面那款/,
  );
  if (ordinal && context.candidates?.length) {
    const i = ordinal[1]
      ? numeral(ordinal[1]) - 1
      : ordinal[0].startsWith("前")
        ? 0
        : context.candidates.length - 1;
    context.topic = context.candidates[i];
  }
  return { ...context, previous: trail[0], trail };
}

export function contextNote(context: Context, items: QueryResultRow[]) {
  const topic = items.find((r) => r.id === context.topic)?.spec?.link;
  return [
    context.complaint && "投诉跟进",
    context.check && "追问" + context.check,
    context.weather,
    context.party && context.party + "人",
    context.tables && context.tables + "桌",
    context.perTable && "每桌" + context.perTable + "位",
    context.budget !== undefined && "预算" + context.budget + "元",
    context.flavor,
    context.value && "看重性价比",
    context.hearty === undefined
      ? undefined
      : context.hearty
        ? "饭量大"
        : "饭量偏小",
    topic && topic + "号",
  ]
    .filter(Boolean)
    .join(" · ");
}
