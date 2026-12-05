import { lowest, verifying, tasteComplaint } from "./voice-policy.ts";
import type { QueryResultRow } from "pg";

export type Context = {
  topic?: string;
  stage?: number;
  online?: number;
  speech?: string;
  previous?: string;
  trail?: string[];
  party?: number;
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

const appetite =
  /能吃|饭量大|大胃王|食量大|吃得多|吃的多|不够吃|够吃|吃饱|多加点/;
const mealQuestion =
  /最低价|底价|便宜吗|清淡|多钱|够不够|推荐几个|套餐|哪款|哪个|推荐|吃什么|多推荐|便宜|贵了|加菜|性价比|划算|预算|人均|选哪|价格|多少钱|多少米|怎么卖|收费|有啥|有什么|包含|哪些菜|辣|味道|口味|锅底|几个人|几人|几位|多少人|几只|几个|能用|预约|能退|怎么拍|下单|第一个|第二个|第三个|前者|后者|这个|那个|这款|刚才|里面|里头|换一个|还有别的|有.+吗/;
const changeTopic =
  /换个话题|重新开始|重新选|忘掉前面|不说这个|不问这个|从头来/;
const unrelated =
  /停车|导航|公交|打车|车费|房型|房态|投诉|售后|订单|退不了|过敏|营业|开门|关门|鱼市|赶海|海景房|地址|在哪里|电话|怎么走|怎么去|发票|日出|晚霞|日落|天气|下雨|温度|多少度|几度/;
const weatherTopic = /日落|日出|晚霞|天气|降雨|下雨|气温|落日|多少度|几度|温度/;
const dates =
  /明天|明晚|明早|后天|今晚|今天|周[末一二三四五六日]|星期.|[0-9]+月[0-9]+[日号]/;

function numeral(s: string) {
  if (s === "两" || s === "双") return 2;
  return /^\d+$/.test(s) ? Number(s) : "零一二三四五六七八九十".indexOf(s);
}

export function needs(q: string) {
  const sizes = [
    ...q.matchAll(/(\d+|[一二两三四五六七八九十双])个?[人位]/g),
  ].map((m) => numeral(m[1]));
  const budget = q.match(
    /(?:预算|不超过|最多|不高于|上限|控制在)(?:是|在|大概)?(\d+)|(\d+)(?:元|块)?(?:以内|以下|预算|左右)/,
  );
  return {
    sizes,
    budget: budget ? Number(budget[1] ?? budget[2]) : undefined,
    flavor: q.match(
      /不吃辣|不辣|清淡|酸辣|咸香|清汤|清甜|椰子鸡|椰奶鸡|盐焗鸡|糟粕醋|椰香/,
    )?.[0],
    hearty:
      appetite.test(q) &&
      !/不太能吃|不怎么能吃|不能吃|能吃辣|能吃吗|可以吃/.test(q),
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
      n.hearty ||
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
  if (!isMealFollowup(q) || productReference(q, items)) return {};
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
      products.length !== p.ids.length &&
      p.intents?.some((i: string) => ["套餐", "商品", "人数"].includes(i))
    )
      break;
    if (
      !products.length &&
      !n.sizes.length &&
      !n.hearty &&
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
    if (n.sizes.length === 1 && !productReference(prior, items))
      context.party ??= n.sizes[0];
    context.budget ??= n.budget;
    if (n.flavor && !productReference(prior, items))
      context.flavor ??= n.flavor;
    if (/饭量小|吃得少|不太能吃/.test(prior)) context.hearty ??= false;
    else if (n.hearty) context.hearty ??= true;
    if (n.value) context.value = true;
    if (
      !focus &&
      (products.length || n.sizes.length || productReference(prior, items))
    ) {
      focus = true;
      context.candidates = products;
      if (products.length === 1) context.topic = products[0];
    }
    if (changeTopic.test(prior) || productReference(prior, items)) break;
  }
  if (!trail.length) return {};
  if (
    current.sizes.length ||
    current.flavor ||
    current.budget !== undefined ||
    current.value ||
    /换一个|还有别的|推荐/.test(q)
  ) {
    delete context.topic;
  }
  if (current.sizes.length) delete context.party;
  if (current.hearty && context.party) delete context.topic;
  if (current.budget !== undefined || /不限预算|不考虑预算/.test(q))
    delete context.budget;
  if (current.flavor || /不限口味|都行/.test(q)) delete context.flavor;
  if (/饭量小|吃得少|不太能吃/.test(q)) delete context.hearty;
  const ordinal = q.match(/第([一二三123])(?:个|款)|前者|后者/);
  if (ordinal && context.candidates?.length) {
    const i = ordinal[1]
      ? numeral(ordinal[1]) - 1
      : ordinal[0] === "前者"
        ? 0
        : context.candidates.length - 1;
    context.topic = context.candidates[i];
  }
  return { ...context, previous: trail[0], trail };
}

export function contextNote(context: Context, items: QueryResultRow[]) {
  const topic = items.find((r) => r.id === context.topic)?.spec?.link;
  return [
    context.check && "追问" + context.check,
    context.weather,
    context.party && context.party + "人",
    context.budget !== undefined && "预算" + context.budget + "元",
    context.flavor,
    context.value && "看重性价比",
    context.hearty && "饭量大",
    topic && topic + "号",
  ]
    .filter(Boolean)
    .join(" · ");
}
