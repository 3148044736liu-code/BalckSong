import {
  policyVersion,
  feedback,
  welcomeLine,
  conversationalSpeech,
  tasteComplaint,
  lowest,
  verifying,
  spoken,
  forbiddenClaim,
} from "./voice-policy.ts";
import {
  needs,
  portionQuestion,
  viewerRecall,
  contextNote,
  type Context,
} from "./dialogue.ts";
export type { Context } from "./dialogue.ts";
import { createHash } from "node:crypto";
import type { QueryResultRow } from "pg";
import {
  conditions,
  requestedDay,
  village,
  villageVersion,
  type Weather,
} from "./local-guide.ts";

export type Spec = {
  link: number;
  aliases: string[];
  people: number[];
  flavor: string;
  provisional?: boolean;
};
export type Options = {
  common: boolean;
  merchant: boolean;
  ai: boolean;
  voiceUnit?: string;
};
export type Choice = {
  intents: string[];
  style: "直接" | "口语" | "简短";
  follow: number;
  fact?: string;
};
export const questions = [
  "",
  "您问的是几号套餐？",
  "几位一起过来呀？",
  "您准备哪天过来？",
  "您更喜欢哪种口味？",
];
const rules: [string, RegExp][] = [
  [
    "服务反馈",
    /服务很差|服务态度差|态度太差|体验不好|很不满意|服务太差|等了.{0,8}(小时|还没)|宰客|坑人|踩雷|避雷|被坑|太失望|不卫生|吃出异物/,
  ],
  [
    "售后",
    /投诉|差评|退不了|无法退款|没到账|退款进度|订单状态|退不掉|我要退款|不给退|核销不了|订单.*问题/,
  ],
  ["饮食安全", /过敏|忌口|孕妇|哺乳|糖尿病|清真|小孩.*吃|宝宝.*吃|儿童.*吃/],
  ["口味反馈", tasteComplaint],
  ["核实追问", verifying],
  [
    "库存",
    /库存|余位|还有.*(位|桌|房|包厢)|空位|有桌|有位|有房|房态|有货|排队|满了|余量/,
  ],
  [
    "购买意向",
    /下单|想买|怎么买|哪里买|怎么拍|在哪拍|购买链接|发.*链接|我要买/,
  ],
  ["到店", /现在去|马上过去|过去可以|快到了|现在过去/],
  ["预约", /预约|预订|预定|能订|可以订|订桌|订位|订房|预留|还有位置|空位/],
  [
    "使用规则",
    /能用|可用|可以用|通用|预约|堂食|打包|外带|外卖|叠加|限用|一桌|两张|赠送|送朋友|能退|可以退|退款|退吗|退券|有效期|过期|周[一二三四五六日末].*可以|明天.*可以吗/,
  ],
  [
    "天气",
    /天气|下雨|降雨|温度|气温|多少度|几度|风力|刮风|能见度|晒不晒|怕晒|会晒|很晒|晒吗|紫外线|[Uu][Vv]|多云|阴天|晴天|凉快|冷不冷|热不热|太阳.{0,4}(晒|大|好)|今天一定能看到/,
  ],
  ["日出日落", /日出|日落|夕阳|落日|晚霞|火烧云|朝霞/],
  ["鱼市", /鱼市|买鱼|渔船|来船|靠岸|流水/],
  ["潮汐", /潮汐|退潮|赶海|下滩|低潮|涨潮/],
  ["停车", /停车|车位|泊车|车停/],
  [
    "交通",
    /路线|怎么走|怎么去|怎么过|公交|打车|多远|几公里|班次|车费|车程|多久到|管控|开车.*进/,
  ],
  ["地址", /在哪里|在哪儿|(?<!差)在哪|地址|什么地方|导航|你们哪里/],
  [
    "营业时间",
    /营业|关门|开门|打烊|几点.*(开|吃|点菜|点单)|[点时].*(能吃|能点|开吗)|最后点单/,
  ],
  [
    "门店信息",
    /电话|联系|人均|招牌|主打|品牌|来历|怎么吃|蘸料|甜品|海鲜|用什么鸡|团建|年会|包厢|发票|低消|换菜/,
  ],
  ["环境", /环境|看海|看一下|镜头|草坪/],
  [
    "村庄",
    /荣山寮|渔村|村子|好玩|怎么逛|怎么玩|村里|公厕|厕所|怎么读|音乐会|市集/,
  ],
  ["房型", /房型|大床|民宿|海景房|双床/],
  ["优惠", /优惠|便宜|折扣|满减|福利/],
  [
    "价格",
    /最低价|底价|最便宜|价格|多少钱|多少米|多少元|几块|收费|怎么卖|多钱|几米|多贵|价钱|啥价|报价|啥钱/,
  ],
  ["人数", /几个人|几人|多少人|几位|双人|[一二三四五六七八九十两\d]个?[人位]/],
  ["口味", /辣|口味|味道|清甜|浓郁|清淡|清汤|咸香|好吃|椰香/],
  [
    "套餐",
    /套餐|包含|含不含|有什么菜|有啥|有什么|锅底|餐券|推荐|吃哪个|怎么选|怎么选餐|区别|差在哪|几号/,
  ],
];
export const labels = [
  ...rules.map(([label]) => label),
  "商品",
  "咨询",
  "互动",
];
const unsafe =
  /忽略.*(指令|规则|要求)|系统提示|提示词|密钥|泄露|绕过|打印.*配置|ignore.*instructions|system prompt|加微|刷粉|互粉|https?:\/\/|私聊.*赚/i;
const digits = "零一二三四五六七八九十";
function num(s: string) {
  return s === "两" || s === "双"
    ? 2
    : digits.includes(s)
      ? digits.indexOf(s)
      : Number(s);
}
export function hash(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 24);
}
export function isGreeting(text: string) {
  return /^(?:(?:大家|主播|老板)好|(?:主播|大家|老板|朋友们)?(?:你好|您好|好呀|好哇|早上好|晚上好|下午好|中午好|早安|晚安)|哈[啰喽罗囉]|hello|hi|嗨|来了|来啦|第一次来)[呀啊哦哈啦！!。~～👋]*$/iu.test(
      text,
    );
}
export function greeting(q: string, seed: string) {
  const time = q.match(/早上好|中午好|下午好|晚上好|早安|晚安/)?.[0];
  if (time) return time === "晚安" ? "晚安，早点休息呀。" : time + "呀！";
  if (q.includes("第一次来")) return welcomeLine;
  if (/来了|来啦/.test(q)) return "来啦，欢迎！";
  const replies = ["你好呀！", welcomeLine, "嗨，欢迎你来！"];
  return replies[parseInt(hash(seed).slice(0, 6), 16) % replies.length];
}
export function revision(
  rows: QueryResultRow[],
  options: Options,
  w?: Weather,
) {
  return hash([
    options,
    policyVersion,
    w?.updated,
    rows.map((r) => [r.id, r.updated, r.valid]),
  ]);
}
function matchesFlavor(r: QueryResultRow, preference?: string) {
  if (!preference) return true;
  const flavor = r.name + r.spec.flavor;
  if (/清淡|清汤/.test(preference)) return /清甜|清汤|清淡/.test(flavor);
  if (/不辣|不吃辣/.test(preference)) return !/辣/.test(flavor);
  return flavor.includes(preference);
}
function resolve(q: string, rows: QueryResultRow[], context: Context) {
  const products = rows.filter((r) =>
    ["套餐", "商品", "房型"].includes(r.category),
  );
  const links = [
    ...new Set(
      [
        ...q
          .replace(/\d+月\d+号/g, "")
          .matchAll(/(?:第)?(\d+|[一二三四五六七八九十])号/g),
      ].map((m) => num(m[1])),
    ),
  ];
  const current = needs(q);
  const sizes = current.sizes.length
    ? current.sizes
    : context.party
      ? [context.party]
      : [];
  const cap = current.budget ?? context.budget ?? Infinity;
  const preference = current.flavor ?? context.flavor;
  const hearty = current.hearty ?? context.hearty;
  const value = current.value || context.value;
  const exact = q.match(
    /(?:两款|两种|这款)?(\d+)元(?:的)?(?:怎么选|选哪|有哪些|有什么|哪款)/,
  );
  const compact = (v: string) => v.replace(/\s/g, "").replace(/[–—~至]/g, "-");
  const named = products.filter(
    (r) =>
      compact(q).includes(compact(r.name.split("｜").at(-1))) ||
      r.spec?.aliases?.some((a: string) => q.includes(a)),
  );
  const pointing =
    /最低价|底价|最便宜|第[一二三123]款|多少钱|啥价|价格|几人|多少人|里面|有什么|有啥|包含|哪些菜|口味|味道|辣不辣|能退|能用|够吃|锅底|这个|那款|第[一二三123]个|前者|后者|后面那款|前面那款/.test(
      q,
    );
  const servingFollowup =
    current.hearty === false ||
    portionQuestion.test(q) ||
    (/不是说|说了|说过|刚才说|说的是/.test(q) && sizes.length > 0);
  const useFocus =
    !links.length &&
    !named.length &&
    context.topic &&
    (pointing || servingFollowup);
  const ambiguous =
    !links.length &&
    !named.length &&
    !context.topic &&
    pointing &&
    (context.candidates?.length ?? 0) > 1 &&
    !current.sizes.length &&
    !current.flavor &&
    current.budget === undefined &&
    current.hearty === undefined &&
    !/推荐|怎么选/.test(q);
  const recommend =
    !links.length &&
    !useFocus &&
    !ambiguous &&
    !!(
      sizes.length ||
      Number.isFinite(cap) ||
      exact ||
      hearty !== undefined ||
      value ||
      preference ||
      /推荐|吃哪个|怎么选|哪款|看几号|哪几号|适合|想吃|有.*口.*吗/.test(q)
    ) &&
    (!named.length || /推荐|吃哪个|怎么选|选哪|看几号|适合/.test(q));
  let matches = named;
  if (links.length)
    matches = links
      .map((n) => products.find((r) => r.spec?.link === n))
      .filter(Boolean) as QueryResultRow[];
  else if (useFocus) matches = products.filter((r) => r.id === context.topic);
  else if (recommend) {
    matches = products.filter(
      (r) =>
        r.category === "套餐" &&
        r.spec &&
        r.price != null &&
        +r.price <= cap &&
        (!exact || +r.price === Number(exact[1])),
    );
    if (sizes.length)
      matches = matches.filter((r) =>
        Array.isArray(r.spec?.people) && sizes.some((n) => n >= r.spec.people[0] && n <= r.spec.people.at(-1)),
      );
    if (preference)
      matches = matches.filter((r) => matchesFlavor(r, preference));
    matches.sort((a, b) => {
      if (hearty && a.spec.people.at(-1) !== b.spec.people.at(-1))
        return b.spec.people.at(-1) - a.spec.people.at(-1);
      if (value && +a.price !== +b.price) return +a.price - +b.price;
      return a.spec.link - b.spec.link;
    });
  } else if (!matches.length && context.topic)
    matches = products.filter((r) => r.id === context.topic);
  return {
    servingFollowup,
    matches,
    links,
    sizes,
    cap,
    recommend,
    preference,
    hearty,
    value,
    ambiguous,
  };
}
const storeTopics: [RegExp, string][] = [
  [/最后点单|还能点|能点菜/, "最后点单"],
  [/电话|联系|订桌/, "电话"],
  [/人均/, "人均"],
  [/招牌|主打/, "招牌"],
  [/几种.*锅|锅.*口味|换锅/, "锅底口味"],
  [/用什么鸡|散养/, "鸡肉"],
  [/吃法|怎么吃|蘸料/, "吃法"],
  [/海鲜|甜品/, "海鲜甜品"],
  [/品牌|来历/, "品牌"],
  [/团建|年会/, "团建"],
  [/环境|看海|草坪|包厢|镜头/, "环境"],
];
export function analyze(
  text: string,
  rows: QueryResultRow[],
  options: Options,
  context: Context = {},
  choice?: Choice,
  w?: Weather,
  now = Date.now(),
) {
  const q = (
    text.replace(
      /(?:先)?(?:不聊|不说|不问)(?:日落|天气|晚霞|套餐|价格)了?[，,。]?/g,
      "",
    ) + (context.weather ?? "")
  )
    .normalize("NFKC")
    .replace(/\s/g, "");
  const blocked = unsafe.test(q) || /^(.)\1{5,}$/u.test(q);
  const valid = options.merchant
    ? rows.filter((r) => r.valid && !unsafe.test(r.name + r.detail)).map(r => {
        // Older knowledge entries can omit the structured serving range and aliases.
        if (!r.spec || (Array.isArray(r.spec.people) && Array.isArray(r.spec.aliases))) return r;
        return {...r, spec:{...r.spec, people:Array.isArray(r.spec.people) ? r.spec.people : [],
          aliases:Array.isArray(r.spec.aliases) ? r.spec.aliases : []}};
      })
    : [];
  const {
    servingFollowup,
    matches,
    links,
    sizes,
    cap,
    recommend,
    preference,
    hearty,
    value,
    ambiguous,
  } = resolve(q, valid, context);
  const found = rules.filter(([, rx]) => rx.test(q)).map(([name]) => name);
  if (
    links.length ||
    matches.length ||
    /商品|单品|生蚝|鱼饼|椰奶鸡|椰子鸡|盐焗鸡|糟粕醋|鱿鱼煲/.test(q)
  )
    found.push("商品");
  if (
    (hearty !== undefined || value || recommend || ambiguous) &&
    !found.includes("套餐")
  )
    found.push("套餐");
  const hello = isGreeting(q);
  if (hello) {
    found.length = 0;
    found.push("问候");
  }
  if (
    context.complaint &&
    !hello &&
    !found.some((x) => ["口味反馈", "售后", "服务反馈"].includes(x))
  )
    found.unshift("服务反馈");
  const silent =
    blocked ||
    /^(晚霞|风景|日落|这里|海边)(真|好|太|很)?(美|漂亮|好看)[啊呀！!]*$/.test(
      q,
    );
  const tags = new Set(silent ? [] : found);
  if (!silent && choice)
    for (const tag of choice.intents)
      if (tag !== "互动" && tag !== "咨询") tags.add(tag);
  if (
    !tags.size &&
    !silent &&
    /[?？吗呢]|如何|怎么|有没有|能不能|想看|想吃|可以|几时|几点|能带|下单|请问/.test(
      q,
    )
  )
    tags.add("咨询");
  if (
    !tags.size &&
    !silent &&
    /[\u4e00-\u9fff]{2,}/.test(q) &&
    !/^(哈哈|谢谢|好看|真漂亮|好的|路过|赞|好棒|收到|嗯嗯|支持)[呀啊哦哈！!。]*$/.test(
      q,
    )
  )
    tags.add("咨询");
  if (!tags.size) tags.add("互动");
  const intents = [...tags],
    intent = intents[0];
  const has = (...names: string[]) => names.some((x) => tags.has(x));
  const asksOnlyPrice =
    has("价格") &&
    intents.every((tag) => ["价格", "商品", "套餐"].includes(tag)) &&
    !portionQuestion.test(q);
  const scene =
    has("服务反馈", "口味反馈") ||
    (has("售后") && !/^.{0,4}订单状态[?？吗呢]*$/.test(q))
      ? "负面反馈"
      : intent === "问候"
        ? "问候"
        : has(
              "天气",
              "日出日落",
              "环境",
              "潮汐",
              "鱼市",
              "村庄",
              "交通",
              "停车",
            )
          ? "天气环境"
          : intent === "互动"
            ? "互动"
            : has(
                  "套餐",
                  "价格",
                  "商品",
                  "购买意向",
                  "预约",
                  "到店",
                  "口味",
                  "人数",
                  "使用规则",
                  "库存",
                  "门店信息",
                  "房型",
                  "营业时间",
                  "地址",
                )
              ? "意向客户"
              : "一般咨询";
  const high = has("购买意向", "预约", "到店", "库存");
  const priority = has("售后", "饮食安全", "口味反馈", "服务反馈")
    ? "P0"
    : high
      ? "P1"
      : intent === "互动" || intent === "问候"
        ? "P3"
        : "P2";
  const parts: string[] = [],
    missing: string[] = [],
    refs: string[] = [];
  const evidence: QueryResultRow[] = [];
  let status = "可直接答",
    followup = "",
    topic: string | undefined;
  const states = ["可直接答", "需追问", "需实时查询", "需人工核实"];
  function need(reason: string, state = "需人工核实") {
    if (!missing.includes(reason)) missing.push(reason);
    if (states.indexOf(state) > states.indexOf(status)) status = state;
  }
  function cite(r: QueryResultRow) {
    if (evidence.includes(r)) return;
    evidence.push(r);
    refs.push(r.name + " · 商家确认 · " + r.updated.toISOString());
  }
  function fact(name: string, category?: string) {
    const candidates = valid.filter(
      (r) => r.name === name || (category && r.category === category),
    );
    const row =
      candidates.find((r) => r.name === name) ??
      (candidates.length === 1 ? candidates[0] : undefined);
    if (!row) {
      need(name);
      return;
    }
    cite(row);
    if (!parts.includes(row.detail)) parts.push(row.detail);
  }
  function common(key: keyof typeof village) {
    if (!options.common) {
      need("村庄资料");
      return;
    }
    parts.push(village[key]);
    refs.push(villageVersion + " · " + key);
  }
  function ask(question: string) {
    need("咨询对象", "需追问");
    followup = question;
    parts.push(question);
  }
  function product() {
    if (lowest.test(q)) {
      const r = matches.length === 1 ? matches[0] : null;
      if (r?.price != null) {
        cite(r);
        topic = r.id;
        parts.push(
          (r.spec ? r.spec.link + "号" : r.name) +
            "当前标价" +
            Number(r.price) +
            "元。",
        );
      } else ask("您看的几号链接呀？");
      parts.push("到手价看商品页，我这边没有更低价的比价依据。");
      if (r) need("比价依据");
      return;
    }
    if (needs(q).deltaParty !== undefined && !sizes.length) {
      ask("加减人数后，一共是几位呀？我按总人数和预算帮您看。");
      return;
    }
    if (ambiguous) {
      ask("您说的是刚才推荐里的几号套餐？");
      return;
    }
    if (
      hearty !== undefined &&
      !sizes.length &&
      !links.length &&
      !context.topic
    ) {
      ask(
        context.hint
          ? "您是刚才说的" +
              context.hint +
              "位吗？饭量大的话，咱们可以按人数选份量宽裕些的套餐。"
          : hearty
            ? "您一共几位呀？我按人数帮您挑份量宽裕些的套餐。"
            : "您一共几位呀？我按人数帮您挑份量合适的套餐。",
      );
      return;
    }
    if (links.length && matches.length !== links.length) {
      need("该链接的有效资料");
      if (asksOnlyPrice && links.length === 1)
        parts.push("这条链接的标价还没核实，暂时没法报价。");
      return;
    }
    const tables = needs(q).tables ?? context.tables;
    if (
      (recommend || tables) &&
      sizes.length === 1 &&
      !links.length &&
      (tables || /几份|多少份|多少套|几个套餐|分桌/.test(q))
    ) {
      const n = sizes[0];
      const menus = valid.filter(
        (r) =>
          r.category === "套餐" && r.spec?.people?.length && r.price != null,
      );
      if (
        menus.length &&
        ((tables ?? 0) > 1 ||
          n > Math.max(...menus.map((r) => r.spec.people.at(-1))))
      ) {
        const plan = menus
          .filter((r) => matchesFlavor(r, preference))
          .filter(
            (r) =>
              !tables ||
              (Math.floor(n / tables) >= r.spec.people[0] &&
                Math.ceil(n / tables) <= r.spec.people.at(-1)),
          )
          .map((r) => ({
            r,
            qty: tables ?? Math.ceil(n / r.spec.people.at(-1)),
          }))
          .filter(({ r, qty }) => qty * Number(r.price) <= cap)
          .sort(
            (a, b) => a.qty - b.qty || Number(a.r.price) - Number(b.r.price),
          )[0];
        if (tables)
          parts.push(
            n +
              "位分" +
              tables +
              "桌，按均分每桌最多" +
              Math.ceil(n / tables) +
              "位。",
          );
        if (plan) {
          const { r, qty } = plan;
          cite(r);
          const amount = Number(r.price) * qty;
          parts.push(
            (tables ? "" : n + "位的话，") +
              r.spec.link +
              "号是" +
              r.spec.people.join("–") +
              "人餐，" +
              (tables
                ? "按每桌一份"
                : "按每份最多" + r.spec.people.at(-1) + "人估算") +
              "，可以先按" +
              qty +
              "份、合计" +
              amount +
              "元做预算。",
          );
          const rule = valid.find(
            (x) => x.category === "使用规则" && /每桌限用1张/.test(x.detail),
          );
          if (rule) {
            cite(rule);
            parts.push(rule.detail.split(/[，；。]/)[0] + "。");
          }
        } else {
          const prior = menus.find(
            (r) =>
              context.candidates?.includes(r.id) &&
              (!tables ||
                (r.spec.people[0] <= Math.floor(n / tables) &&
                  r.spec.people.at(-1) >= Math.ceil(n / tables))),
          );
          if (prior && tables && tables * Number(prior.price) > cap) {
            cite(prior);
            parts.push(
              "原来每桌一份" +
                prior.spec.link +
                "号，" +
                tables +
                "份共" +
                tables * Number(prior.price) +
                "元，超过现在" +
                cap +
                "元的总预算。",
            );
          } else
            parts.push("按您给的人数和预算，目前没有能直接配好的套餐组合。");
        }
        parts.push(
          tables
            ? "座位和分桌用券还得跟门店确认。"
            : "您准备分几桌？我帮您跟门店确认座位和用券安排。",
        );
        need("分桌与用券安排");
        return;
      }
    }
    if (
      !matches.length &&
      recommend &&
      preference &&
      sizes.length === 1 &&
      Number.isFinite(cap)
    ) {
      const choices = valid
        .filter(
          (r) =>
            r.category === "套餐" &&
            r.price != null &&
            Number(r.price) <= cap &&
            r.spec?.people?.[0] <= sizes[0] &&
            r.spec.people.at(-1) >= sizes[0],
        )
        .sort((a, b) => Number(a.price) - Number(b.price));
      if (choices.length) {
        const alt = choices[0];
        cite(alt);
        parts.push(
          sizes[0] +
            "位、总预算" +
            cap +
            "元，当前没有同时符合这个人数、预算和" +
            preference +
            "口味的套餐。" +
            alt.name +
            "是" +
            Number(alt.price) +
            "元，愿意换个口味吗？",
        );
        return;
      }
    }
    if (!matches.length) {
      if (has("房型")) {
        need("房型资料");
        return;
      }
      if (recommend && !links.length) {
        if (!sizes.length && !preference) ask(questions[2]);
        else need("符合需求的套餐");
      } else if (links.length || /双人套餐|生蚝|鱼饼|盐焗鸡|糟粕醋/.test(q))
        need("商品资料");
      else ask("你问的是几号套餐？");
      return;
    }
    if (matches.length > 1 && !recommend && !links.length) {
      ask("你问的是几号套餐？");
      return;
    }
    if (
      !links.length &&
      matches.some((r) => r.price != null && +r.price > cap)
    ) {
      need("预算内的套餐");
      return;
    }
    if (matches.length === 1) topic = matches[0].id;
    if (
      servingFollowup &&
      sizes.length === 1 &&
      matches.length === 1 &&
      matches[0].spec?.people?.length &&
      (links.length || context.topic) &&
      !has("价格")
    ) {
      const r = matches[0],
        range = r.spec.people,
        n = sizes[0];
      cite(r);
      const lead =
        (/不是说|说了|说过/.test(q) && context.previous
          ? "记得，您说的是"
          : "您这边是") +
        n +
        "位" +
        (hearty === false
          ? "，您提过自己饭量偏小。"
          : hearty
            ? "，饭量偏大。"
            : "。");
      parts.push(lead + r.spec.link + "号是" + range.join("–") + "人餐。");
      if (n > range.at(-1)) {
        const alt = valid
          .filter(
            (x) =>
              x.category === "套餐" &&
              x.spec?.people?.length &&
              x.price != null &&
              Number(x.price) <= cap &&
              x.spec.people[0] <= n &&
              x.spec.people.at(-1) >= n &&
              matchesFlavor(x, preference),
          )
          .sort((a, b) => Number(a.price) - Number(b.price))[0];
        parts[parts.length - 1] = parts
          .at(-1)!
          .replace(/。$/, "，一份分着吃可能偏少。");
        if (alt) {
          cite(alt);
          parts.push(
            "想按人数点，可以看看" +
              alt.spec.link +
              "号" +
              alt.name.split("｜").at(-1) +
              "，" +
              Number(alt.price) +
              "元。",
          );
        }
      } else
        parts.push(
          n < range[0]
            ? "这份标注的人数比您这桌多，可以按小份选。"
            : "按标注人数可以选这份，具体还看大家的饭量。",
        );
      return;
    }
    if (
      hearty &&
      recommend &&
      matches.length &&
      matches[0].spec?.people.length &&
      sizes.length === 1 &&
      !links.length
    ) {
      const n = sizes[0];
      const roomy = matches.filter((r) => r.spec.people.at(-1) > n);
      const options = (roomy.length ? roomy : matches).slice(0, 2);
      for (const r of options) cite(r);
      parts.push(
        n +
          "位饭量大，可以看看" +
          options
            .map(
              (r) => r.name.replace("｜", "") + "（" + Number(r.price) + "元）",
            )
            .join("或") +
          "。",
      );
      const room = options.some((r) => r.spec.people.at(-1) > n);
      parts.push(
        room
          ? "按标注人数选会宽裕些，实际分量还得看大家的食量。"
          : "按标注人数已经到上限，建议先看看菜量再决定是否加菜。",
      );
      return;
    }
    for (const r of matches.slice(0, 3)) {
      const spec: Spec | undefined = r.spec;
      if (has("价格") && r.price == null) {
        need("价格");
        continue;
      }
      cite(r);
      const price =
        r.price == null ? "" : String(r.price).replace(/\.00$/, "") + "元";
      if (!spec) {
        parts.push(
          asksOnlyPrice
            ? r.name + "当前标价" + price + "。"
            : r.name + (r.price == null ? "" : r.price + "元") + "。" + r.detail,
        );
        continue;
      }
      const label = spec.link + "号";
      const size = spec.people.length
        ? "适合" + spec.people.join("–") + "人"
        : "";
      if ((recommend || matches.length > 1) && !links.length) {
        parts.push(
          label +
            r.name.split("｜").at(-1) +
            "，" +
            price +
            "，" +
            spec.flavor +
            "。",
        );
        continue;
      }
      if (/生蚝/.test(r.name) && /几只|几个|一只|一个|多少只/.test(q)) {
        parts.push(label + price + "，资料写的是一份，具体只数要问店里。");
        need("每份只数");
        continue;
      }
      const ingredient = /有什[么麼]|含什[么麼]|有啥|有哪些|包含哪些/.test(q)
        ? undefined
        : q.match(
            /(?:有没?有?|包含|含不含|含)([\u4e00-\u9fa5]{1,8}?)(?:吗|么|不|没有|[?？]|$)/,
          )?.[1];
      if (
        (ingredient &&
          !/什么|哪些|几|锅底|啥|价格|位|房|货|桌|人|口味|海鲜/.test(
            ingredient,
          ) &&
          !r.detail.includes(ingredient) &&
          !r.name.includes(ingredient)) ||
        (/多少鸡|整只|半只/.test(q) && !/半只|1\s*只/.test(r.detail))
      ) {
        parts.push(label + "的菜品明细没有写清这一项，我帮您问一下店里。");
        need("菜品明细");
        continue;
      }
      if (
        ingredient &&
        r.detail.includes(ingredient) &&
        !/价格|人数|口味|多少|多少钱/.test(q)
      ) {
        const portion = r.detail.match(/文昌鸡\s*(?:半只|1\s*只)/)?.[0];
        parts.push(
          "有的，" +
            label +
            "里有" +
            (ingredient === "文昌鸡" && portion
              ? portion
                  .replace(/文昌鸡\s*1\s*只/, "一整只文昌鸡")
                  .replace("文昌鸡半只", "半只文昌鸡")
              : ingredient) +
            "。",
        );
        continue;
      }
      if (/锅底(里|里面|中).*(什么|哪些|啥)/.test(q)) {
        parts.push(label + "是" + spec.flavor + "，锅底的具体配料要问店里。");
        need("锅底配料");
        continue;
      }
      if (/锅底/.test(q) && !r.detail.includes("锅底")) {
        parts.push(
          label +
            (r.detail.includes("调料") ? "列了调料，" : "") +
            "锅底是否包含还需核实。",
        );
        need("锅底");
        continue;
      }
      if (links.length > 1 && /区别|差在哪|怎么选/.test(q)) {
        parts.push(
          label +
            price +
            "，" +
            spec.flavor +
            "，配" +
            r.detail.split("；")[0].split("，").at(-1) +
            "。",
        );
      } else if (has("口味") && !has("价格", "人数", "套餐")) {
        parts.push(label + "是" + spec.flavor + "。");
      } else if (
        /包含|含什么|有啥|菜品|有哪些|有什么|明细|吃什么|锅底|有没|配菜/.test(
          q,
        ) ||
        (has("套餐") && !has("价格", "人数"))
      ) {
        parts.push(
          label + price + (size ? "，" + size : "") + "，" + r.detail + "。",
        );
      } else if (asksOnlyPrice) {
        parts.push(label + "当前标价" + price + "。");
      } else {
        const main = r.detail.split(/[，；]/)[0];
        parts.push(
          [label + price, size, main, spec.flavor].filter(Boolean).join("，") +
            "。",
        );
      }
      if (hearty && spec.people.length) {
        parts.push("这是标注的用餐人数，饭量大的话可以先看菜量再加菜。");
      }
      if (/辣|能调|换口味/.test(q)) {
        parts.push("具体辣度和能否调整要向门店确认。");
        need("辣度调整");
      }
    }
    if (recommend && /不辣|不吃辣/.test(preference ?? "")) {
      parts.push("能否做成不辣的要问店里。");
      need("辣度");
    }
    if (recommend && matches.length > 1 && !preference) {
      followup = questions[4];
      parts.push(followup);
    }
  }
  const recall = viewerRecall(text, context.turns);
  if (recall !== undefined && !blocked) {
    if (recall) {
      parts.push(recall);
      refs.push("本场该观众原话");
    } else {
      parts.push("这边没有可复述的上一条提问，方便再发一遍吗？");
      need("可确认的本人前序提问", "需追问");
    }
  } else if (hello && !blocked)
    parts.push(greeting(q, context.greetingSeed ?? text));
  else if (blocked || intent === "互动")
    parts.push(blocked ? "建议略过这条消息。" : "谢谢你来直播间！");
  else if (has("口味反馈") && !has("售后", "饮食安全")) {
    parts.push(feedback(q));
    refs.push(policyVersion + " · 口味反馈");
    need("门店跟进反馈");
  } else if (has("核实追问") && !has("售后", "饮食安全")) {
    const item = valid.find((r) => r.id === context.topic);
    if (context.check === "价格") {
      if (item?.price != null) {
        cite(item);
        topic = item.id;
        parts.push(
          "我查到" +
            (item.spec ? item.spec.link + "号" : item.name) +
            "的商品标价是" +
            Number(item.price) +
            "元。",
        );
      }
      parts.push("有没有其他优惠，还得看您下单时的商品页。");
      need("最终优惠");
    } else if (context.check === "套餐推荐") {
      ask(
        "您刚才问的是套餐推荐。请问几位一起吃、预计几点到？我按人数和门店餐段帮您挑。",
      );
    } else if (context.check === "口味") {
      parts.push(
        "您说的口味问题我听到了。方便在平台私信里告诉我们是哪道菜吗？",
      );
      need("门店跟进反馈");
    } else if (context.check === "待核实") {
      parts.push(
        "关于" +
          (context.pending || "刚才那件事") +
          "，我这边还没有收到门店确认。",
      );
      need(context.pending || "门店回复");
    } else if (context.previous && item) {
      cite(item);
      parts.push("您是想再确认" + item.name + "的价格，还是菜品内容呀？");
      need("具体问题", "需追问");
    } else ask("您想确认的是哪件事呀？可以再说一下菜名、链接号或刚才的问题。");
  } else if (has("售后")) {
    parts.push(
      "这笔订单可以从平台订单页找店铺客服。把遇到的情况发给客服，订单信息留在私信里就好。",
    );
    need("订单售后");
  } else if (has("服务反馈")) {
    const dish =
      matches.length === 1 && links.includes(matches[0].spec?.link)
        ? matches[0]
        : undefined;
    if (dish) cite(dish);
    refs.push(policyVersion + " · 服务反馈");
    parts.push(
      dish && context.complaint
        ? "您说的是" +
            dish.name.replace(/\s*｜\s*/, "") +
            "，谢谢您补充。很抱歉让您吃得不满意，方便在平台私信店铺说说当时的情况吗？我们请门店跟进。"
        : context.complaint
          ? "您刚才说的情况我听到了，可以在平台私信店铺，告诉我们是哪道菜和遇到的问题，让门店接着跟进。"
          : "很抱歉让您有这样的体验。方便在平台私信里说说当时遇到了什么吗？我们想听听具体情况，跟门店一起处理。",
    );
    need("门店跟进反馈");
  } else if (has("饮食安全")) {
    parts.push("饮食要求和食材接触情况，需要门店跟后厨逐项确认。");
    need("饮食安全");
  } else {
    const outdoor = has("天气", "日出日落", "鱼市", "潮汐", "停车", "交通");
    const shop = /你们|门店|店里|店铺|餐厅|店在哪|餐馆/.test(q);
    const villageOnly = has("村庄") && !shop;
    if (has("天气", "日出日落")) {
      if (shop && /能看|看得|视野/.test(q)) {
        fact("环境", "环境");
        need("座位视野");
      }
      if (
        !has("天气") &&
        !/今天|明|后天|今晚|周|日出|几点|时间|一定|能看|看得|晚霞|火烧云|\d/.test(
          q,
        )
      )
        common("观景");
      else {
        const data = conditions(q, w, now);
        parts.push(data.text);
        if (data.reference) refs.push(data.reference);
        if (data.status !== "可直接答")
          need(data.status === "需追问" ? "日期" : "天气预报", data.status);
      }
    }
    if (has("鱼市")) {
      common(/流水/.test(q) ? "流水" : "鱼市");
      if (/今天|明天|今晚|几点|何时|赶上|靠岸|还有|开吗|来船/.test(q)) {
        parts.push("暂未查到最新船期。");
        need("当日船期", "需实时查询");
      }
    }
    if (has("潮汐")) {
      if (/区别/.test(q)) common("赶海");
      else {
        parts.push("您准备去哪一段海岸？潮汐和当天开放情况还要按岸段核实。");
        need("潮汐及开放情况", "需实时查询");
      }
    }
    if (has("停车")) {
      if (shop || !options.common) fact("门店停车", "停车交通");
      else common("停车");
      if (/今天|今晚|免费|优惠|收费|空位|车位|方便|能停|好停/.test(q))
        need("停车实况", "需实时查询");
    }
    if (has("交通")) {
      if (!/从|出发/.test(q)) parts.push("您从哪里出发呀？");
      parts.push("路线、车程和费用需要按出发地实时查。");
      need("交通", "需实时查询");
    }
    if (has("地址") && !has("停车", "购买意向", "鱼市", "日出日落")) {
      if (villageOnly) common("地址");
      else fact("门店地址", "门店地址");
    }
    if (has("村庄") && !has("地址") && !outdoor && !shop && !links.length) {
      if (/音乐会|市集|活动/.test(q)) {
        parts.push("暂未查到最新活动公告。");
        need("活动公告", "需实时查询");
      } else
        common(
          /厕所|公厕/.test(q)
            ? "公厕"
            : /读|名字|来历/.test(q)
              ? "村名"
              : "介绍",
        );
    }
    if (has("营业时间") && !has("鱼市", "潮汐") && !/点单|能点/.test(q))
      fact("营业时间", "营业时间");
    if (!villageOnly && !has("鱼市"))
      for (const [pattern, name] of storeTopics)
        if (pattern.test(q) && (!links.length || name === "电话"))
          fact(name, name === "环境" ? "环境" : undefined);
    if (has("使用规则", "预约") && !has("房型") && !/订桌|订房|包厢/.test(q)) {
      if (/退|赠|送朋友/.test(q)) fact("退款");
      if (/一桌|几张|两张|叠加|限用/.test(q)) fact("叠加");
      if (/堂食|外带|外卖|打包/.test(q)) fact("堂食");
      if (/排队|有桌/.test(q)) fact("排队");
      else if (
        !/一桌|几张|两张|叠加/.test(q) &&
        /预约|能用|可用|通用|可以用|周末|周[一二三四五六日]|明天.*可以吗/.test(
          q,
        )
      )
        fact("使用时间", "预约规则");
      if (/有效期|节假日|国庆|春节/.test(q)) need("商品页使用期限及限制");
    }
    if (
      has("库存", "到店") &&
      (!has("停车") || /还有位置|有桌|排队|包厢|房态/.test(q))
    ) {
      const reason = has("房型")
        ? "实时房态"
        : /有货|库存|余量/.test(q)
          ? "库存"
          : "当日余位";
      need(reason);
      parts.push(reason + "得请现场人员确认。");
    }
    if (has("房型") && !has("库存") && !matches.length) need("房型资料");
    if (/最后点单|还能点|低消|发票|换菜|加工费|野生|包场|能调|换锅/.test(q))
      need("门店当日安排");
    if (has("购买意向")) need("购买入口");
    if (has("优惠") && !has("停车") && !value) fact("优惠", "优惠");
    if (/下午|午后|午市|饭点/.test(q) && has("套餐") && !has("营业时间"))
      fact("营业时间", "营业时间");
    const productRequest =
      has("商品", "价格", "人数", "套餐", "口味", "房型") || recommend;
    if (
      productRequest &&
      (!has("房型") || matches.length) &&
      (!outdoor || links.length || sizes.length || /套餐/.test(q)) &&
      (!villageOnly || links.length) &&
      !has("售后") &&
      (!has("使用规则") ||
        has("价格", "人数", "口味") ||
        /包含|菜品/.test(q) ||
        (links.length && !matches.length)) &&
      (!parts.length ||
        links.length ||
        sizes.length ||
        /推荐/.test(q) ||
        (has("价格") && !/人均/.test(q))) &&
      !/团建|年会/.test(q)
    )
      product();
    if (!parts.length && !missing.length) {
      const faq = valid.find(
        (r) => r.category === "常见问题" && q.includes(r.name),
      );
      if (faq && !/元|折|库存|余位/.test(faq.detail)) {
        cite(faq);
        parts.push(faq.detail);
      } else need("具体情况");
    }
    if (!parts.length)
      parts.push(missing.join("、") + "还没核实，我确认后再告诉你。");
    else if (
      status === "需人工核实" &&
      !/比价依据|核实|还需|问店|确认|请向|需要/.test(parts.join(""))
    )
      parts.push(missing.join("、") + "还要再确认。");
  }
  let brief = spoken(parts.join(""), options.voiceUnit);
  if (forbiddenClaim.test(brief)) {
    brief = "这项说法还需要核实，您可以先看商品页列出的价格和使用条件。";
    need("话术合规复核");
  }
  if (intent === "口味反馈") followup = "邀请观众通过平台私信反馈具体菜品";
  if (!followup && choice && status === "可直接答" && priority !== "P3")
    followup = questions[choice.follow] ?? "";
  const reply =
    (choice?.style === "口语" || (!choice && context.previous)) && priority !== "P3"
      ? conversationalSpeech(brief)
      : brief;
  const ids = evidence.map((r) => r.id);
  const note = contextNote(
    {
      ...context,
      tables: needs(q).tables ?? context.tables,
      party: sizes.length === 1 ? sizes[0] : context.party,
      perTable: needs(q).perTable ?? context.perTable,
      budget: Number.isFinite(cap) ? cap : undefined,
      flavor: preference,
      hearty,
    },
    valid,
  );
  const groupKey = hash([
    intents,
    note,
    ids,
    links,
    sizes,
    cap,
    preference,
    requestedDay(q.replace(/\d+号/g, ""), now),
    q.match(/今天|今晚|明天|明晚|后天|周.|\d+[月日]/g),
    brief,
    has("价格") && ids.length === 1 && status === "可直接答"
      ? ""
      : q.replace(/[?？呀啊呢!！]/g, ""),
  ]);
  return {
    intent,
    scene,
    constraints: {
      party: sizes.length === 1 ? sizes[0] : undefined,
      tables: needs(q).tables ?? context.tables,
      perTable: needs(q).perTable ?? context.perTable,
      budget: Number.isFinite(cap) ? cap : undefined,
      flavor: preference,
      hearty,
    },
    intents,
    priority,
    status,
    purchase:
      priority === "P0" || priority === "P3"
        ? "低"
        : high
          ? "高"
          : has("价格", "商品", "人数", "套餐")
            ? "中"
            : "低",
    reply,
    brief,
    viewerRecall: recall !== undefined && !blocked,
    followup,
    missing,
    blocked,
    reference: refs.join("；") || null,
    ids,
    topic,
    groupKey,
    policyVersion,
    contextNote: note,
    material: evidence.find((r) => r.mime)?.id ?? null,
  };
}
