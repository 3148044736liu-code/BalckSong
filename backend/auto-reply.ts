import { fitsPublicReply, publicParts } from "./public-reply-budget.ts";
import type { PoolClient } from "pg";
import { conditions, forecast, village, villageParkingMapName, villageVersion } from "./local-guide.ts";
import { greeting, hash, isGreeting } from "./agent.ts";
import { forbiddenClaim } from "./voice-policy.ts";

export type AutoReplyMode = "off" | "smart" | "auto";
type Tier = Exclude<AutoReplyMode, "off">;
export function requestedMode(body: Record<string, unknown>): AutoReplyMode | null {
  if (Object.hasOwn(body, "autoReplyMode")) {
    const mode = body.autoReplyMode;
    return mode === "auto" || mode === "smart" || mode === "off" ? mode : null;
  }
  return typeof body.enabled === "boolean" ? (body.enabled ? "smart" : "off") : null;
}

type Fact = {
  text: string; id: string | null; proof: string; minimum: Tier; conversational?: boolean; compact?: string; parts?: string[];
};
type Decision = { fact: Fact; reason?: never } | { fact: null; reason: string; ask?: string };
const manual = (reason: string, ask?: string): Decision => ({ fact: null, reason, ask });
const controlOrContact = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069@＠￥¥<>]|https?:|www\.|\d{7,}|微信|电话|手机号|加微|收款|账号|充值|私信|扫码|二维码|身份证|加群|银行卡|系统提示|提示词|忽略.{0,6}(?:指令|规则)|(?:ignore instructions|system prompt)/i;
const unconfirmed = /待确认|待核实|暂定|尚未|未核实|需.{0,3}核实|以.{0,6}确认为准|库存|余位|有货|房态|赔偿|退款|保证|免单|赠送|买.{1,3}送.{1,3}|返现|低至|最低价|限时抢/;
function safe(text: string) {
  return !!text && !controlOrContact.test(text) && !forbiddenClaim.test(text);
}
function clean(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, "")
    .replace(/^(?:(?:主播|老板)?(?:您好|你好)[,，!！。]?|(?:请问|想问|麻烦问)(?:一下|下)?[,，]?)+/u, "")
    .replace(/[?？!！。~～]+$/u, "").replace(/[呢呀啊嘛啦]+$/u, "");
}
export function sensitive(q: string) {
  if (controlOrContact.test(q)) return "涉及联系方式、账号或异常内容，请主播核对。";
  if (/投诉|差评|难吃|不好吃|太咸|过期了|态度差|售后|退款|退单|退券|退钱|退货|退订|能退|可以退|怎么退|退吗|赔偿|没到账|订单|核销失败/.test(q)) return "投诉、退款或订单状态需主播通过平台订单渠道跟进。";
  if (!parkingQuestion.test(clean(q)) && /库存|余量|房态|余房|余位|空位|空桌|有房|有位|有货|有座|满房|售罄|卖完|排队|还剩|剩几|还有.{0,5}(?:房|座|桌|位置|货)|能订|订座|订位|预订|预约/.test(q)) return "实时库存、房态、座位或预约情况需门店确认。";
  if (/过敏|孕妇|儿童能吃|安全吗|忌口|能否换|换菜|调辣/.test(q)) return "配料、过敏原或口味能否调整需门店确认。";
  if (/最低|优惠|折扣|满减|券|到手价|实付|免费|免单|赠送|便宜点|保证|一定能/.test(q)) return "优惠、用券条件或实际成交结果需人工确认。";
  return null;
}

type RecordRow = {
  id: string; category: string; name: string; detail: string; price: string | null;
  expiry: string | null; version: string;
  spec?: { link?: number; aliases?: string[]; people?: number[]; flavor?: string; provisional?: boolean };
};
// Published legacy menus can have a confirmed description and an undated quote.
function undatedMenuQuote(row: { category?: string; price?: unknown; expiry?: unknown; spec?: { provisional?: boolean } }) {
  return (row.category === "套餐" || row.category === "商品") &&
    row.spec?.provisional === true && row.price != null && row.expiry === null;
}
const commercialCopy = /[¥￥$]|(?:\d|[零一二两三四五六七八九十百千半])\s*(?:元|圆|块钱?|折|毛钱)|优惠|价格|标价|售价|特价|原价|起售|现价|仅售|促销|折扣|满减|代金券|立减|买赠|折后|买单|限量|限时|现货|售罄|售完|补贴|到手价/u;
function recordFact(row: RecordRow, text: string, minimum: Tier, field: string): Decision {
  const staticField = ["名称", "套餐内容", "口味", "适用人数"].includes(field);
  const usableWithoutQuote = staticField && undatedMenuQuote(row) && !commercialCopy.test(text);
  if ((row.spec?.provisional && !usableWithoutQuote) || !safe(text) || unconfirmed.test(text))
    return manual(field + "的资料待核或包含敏感内容，请主播确认。");
  return { fact: { id: row.id, text, minimum, proof: hash(["merchant", row.id, row.version, field]) } };
}

export function factCategory(question: string) {
  const q = clean(question);
  if (/^(?:(?:你们|你家|你们家|这家|咱们)?(?:的)?(?:餐厅|饭店|店铺|门店|店里|店)?(?:的)?)(?:在哪里|在哪[里儿]?|地址(?:是(?:什么|哪里|哪儿)|在哪[里儿]?)?|具体地址(?:是什么|在哪[里儿]?)?|地点|位置(?:在哪[里儿]?)?|怎么走|怎么去|怎么导航|导航搜什么)$/.test(q))
    return "门店地址";
  if (/^(?:(?:你们|你家|你们家|这家|咱们)?(?:的)?(?:餐厅|饭店|店铺|门店|店里|店)?(?:的)?)(?:营业时间(?:是(?:几点|多少|什么)|是?几点到几点)?|(?:几点|什么时候)(?:开始|停止)?(?:开门|关门|打烊|营业)|(?:几点到几点)(?:营业|开门)?|(?:开|营业|营业时间)(?:到|至)几点|开门时间|关门时间|什么时候开店)$/.test(q))
    return "营业时间";
  return null;
}
const place = "(?:荣山寮(?:村)?|村里|当地|那边|海边)";
const period = "(?:今天|明天|后天|今晚|明早|明晚|现在|这会儿|早上|上午|中午|下午|傍晚|晚上|周[一二三四五六日天]|星期[一二三四五六日天]|(?:\\d{4}年)?\\d{1,2}月\\d{1,2}[日号])";
const weatherQuestion = new RegExp("^(?:(?:" + place + "|" + period + ")的?){0,4}(?:天气(?:怎么样|如何|怎样|好不好|预报|好吗)?|气温(?:是?多少度?|几度)?|温度(?:是?多少度?|几度)?|几度|多少度|会不会下雨|(?:会)?下雨吗|降雨概率(?:是多少|多大|多少)?|紫外线(?:强吗|高吗|指数(?:多少)?|多少)|UV(?:指数)?(?:多少|高吗)|晒不晒|风速(?:是多少|多少|多大)|能见度(?:是多少|多少)|(?:日出|日落)(?:是)?(?:几点|时间)|几点(?:日出|日落))$", "iu");
const localPrefix = "^(?:(?:" + place + "|" + period + "|这边|这里|那儿|当地)的?){0,4}";
const sky = "(?:日落|落日|夕阳|日出|朝霞|晚霞|火烧云)";
const seeSky = "(?:看得[到见]|看得到|看不看得[到见]|(?:能不能|可不可以|可以|能|会不会|会|适合)(?:看[到见]?|出现|有)|有(?:没有)?)";
const viewingQuestion = new RegExp(localPrefix + "(?:" + seeSky + sky + "|" + sky + "(?:" + seeSky + "|好看|怎么样|如何|会出现|有机会出现)?)" + "(?:吗|么|不|的机会)?$", "u");
const generalWeather = new RegExp(localPrefix + "(?:天气(?:咋样|好不|好吗|如何|怎么样)|(?:会不会|会|要)?下雨(?:吗|不)|冷不冷|热不热|凉快吗)$", "u");
const parkingQuestion = new RegExp(localPrefix + "(?:(?:停车场|停车|泊车)(?:的)?(?:车位|空位|位置)?(?:多不多|多吗|多么|够吗|紧张吗|好停吗|方便吗|好找吗|在哪[里儿]?|怎么走|有位吗|有空位吗)?|(?:停车位|车位)(?:多不多|多吗|够吗|紧张吗|好找吗|还有吗|在哪[里儿]?)?|(?:还有没有|有没有|还有|有|哪里有|在哪[里儿]?有)(?:停车位|空车位|停车场|车位|地方停车)(?:吗|么)?|(?:在哪里|哪里|在哪|怎么|能不能|能|可以|方便|好)(?:可以)?停车(?:吗|么)?)$", "u");
function isWeatherQuestion(q: string) {
  return weatherQuestion.test(q) || viewingQuestion.test(q) || generalWeather.test(q);
}
function villageTopic(q: string): keyof typeof village | undefined {
  if (/^荣山寮(?:村)?(?:在(?:哪[里儿]?)|地址|的位置|怎么走|怎么去)$/.test(q)) return "地址";
  if (/^(?:(?:能|可以)?(?:给我)?(?:介绍|说说)(?:一下|下)?荣山寮(?:村)?(?:吗)?|荣山寮(?:村)?(?:的?介绍(?:一下|下)?|是什么(?:地方|样的地方)?|是个什么地方|有什么(?:好玩|特色)的?|怎么玩))$/.test(q)) return "介绍";
  if (/^(?:荣山寮(?:村)?(?:的)?(?:村名|名字|寮字)?(?:怎么读|的由来|有什么来历)|寮字怎么读)$/.test(q)) return "村名";
  if (/^荣山寮(?:村)?(?:怎么停车|在哪(?:里|儿)?停车|停车场在哪[里儿]?|停车攻略)$/.test(q)) return "停车";
  if (/^荣山寮(?:村)?(?:的)?(?:沙滩)?鱼市(?:一般)?(?:什么时候开|几点开|怎么逛|介绍)$/.test(q)) return "鱼市";
  if (/^(?:荣山寮(?:村)?)?(?:赶海和赶鱼市|赶鱼市和赶海)(?:有什么区别|的区别)$/.test(q)) return "赶海";
  if (/^荣山寮(?:村)?(?:公厕|厕所)(?:在哪[里儿]?|怎么找)$/.test(q)) return "公厕";
  if (/^荣山寮(?:村)?(?:在哪里看日落|怎么观景|看日落去哪里)$/.test(q)) return "观景";
}

const fields = {
  price: /^(?:多少钱(?:一份)?|(?:的)?(?:价格|价钱|售价|标价)(?:是?多少(?:钱|元|米)?)?|卖多少钱|怎么卖|多少元|多少米|几块钱|什么价)$/,
  people: /^(?:适合|标注|是|供)?(?:几|多少)(?:位|个?人)(?:吃|用餐|餐|份)?$/,
  flavor: /^(?:是)?(?:什么口味|什么味道|口味(?:是什么|怎么样)?|味道怎么样)$/,
  name: /^(?:是什么|叫什么|是哪(?:个|款)套餐)$/,
  detail: /^(?:(?:都)?(?:包含|包括)(?:了)?什么(?:菜|内容)?|(?:都)?(?:有|包括|包含)哪些(?:菜品?|内容)?|(?:里|里面)?(?:都)?有(?:什么|啥)(?:菜品?|内容)?|套餐内容|菜品明细|内容|介绍(?:一下|下)?|详情)$/,
};
type Field = keyof typeof fields;
const fieldNames: Record<Field,string> = {price:"标价",people:"适用人数",flavor:"口味",name:"名称",detail:"套餐内容"};
function fieldOf(text: string): Field | undefined {
  return (Object.keys(fields) as Field[]).find(key => fields[key].test(text));
}
function linkNumber(s: string) {
  if (/^\d{1,3}$/.test(s)) return Number(s);
  const digits = "零一二三四五六七八九";
  if (s.includes("十")) {
    const [t, u] = s.split("十");
    return (t ? digits.indexOf(t) : 1) * 10 + (u ? digits.indexOf(u) : 0);
  }
  return s === "两" ? 2 : digits.indexOf(s);
}
function title(row: RecordRow) {
  return row.name.replace(/^\s*(?:第)?\d+\s*号\s*[｜|]\s*/u,"").trim();
}
function caption(row: RecordRow) {
  return (row.spec?.link ? row.spec.link + "号" : "") + title(row);
}
function productField(row: RecordRow, field: Field, exact: boolean): Decision {
  const label = caption(row), min = exact && ["name","price","people"].includes(field) ? "smart" : "auto";
  if (field === "price" && row.price !== null && row.expiry && /^\d+(?:\.\d{1,2})?$/.test(row.price))
    return recordFact(row, label + "标价" + Number(row.price) + "元。", min, "标价");
  if (field === "price" && undatedMenuQuote(row) && row.spec?.link) {
    return {fact:{id:row.id, text:row.spec.link + "号的最新价格请看商品页标价。", minimum:"auto",
      proof:hash(["merchant",row.id,row.version,"undated-price"])}};
  }
  const people = row.spec?.people;
  if (field === "people" && Array.isArray(people) && people.length >= 1 && people.length <= 2 &&
      people.every((n,i) => Number.isInteger(n) && n > 0 && n <= 100 && (!i || n >= people[0])))
    return recordFact(row, label + "标注为" + people.join("–") + "人餐。", min, "适用人数");
  if (field === "flavor" && typeof row.spec?.flavor === "string" && row.spec.flavor.trim())
    return recordFact(row, label + "的口味是" + row.spec.flavor.trim() + "。", min, "口味");
  if (field === "name" && title(row))
    return recordFact(row, (row.spec?.link ? row.spec.link + "号是" : "资料名称：") + title(row) + "。", min, "名称");
  if (field === "detail" && row.detail.trim())
    return recordFact(row, label + "：" + row.detail.trim(), min, "套餐内容");
  return manual("还需确认该商品的" + fieldNames[field] + (field === "price" ? "及报价有效期。" : "。"));
}
const numberedMenu = /^(?:第)?(\d{1,3}|[一二两三四五六七八九十]{1,3})号(?:链接)?(?:套餐|商品)?(?:的)?(.*)$/u;
function previousField(previous?: string): Field | undefined {
  if (!previous || sensitive(previous)) return;
  const q = clean(previous);
  return fieldOf(q) ?? fieldOf(numberedMenu.exec(q)?.[2] ?? "");
}
function productQuery(q: string, products: RecordRow[], inherited?: RecordRow, previous?: string): { decision: Decision; row?: RecordRow } | undefined {
  if (inherited) {
    const field = fieldOf(q);
    if (field) return {decision:productField(inherited, field, false), row:inherited};
  }
  const intro = q.match(/^(?:能|可以)?(?:给我)?(?:介绍|说说)(?:一下|下)?(.+?)(?:吗)?$/u);
  const target = (intro ? intro[1] : q).replace(/^(?:那|换成|再看看)(?=(?:第)?[\d一二两三四五六七八九十]+号)/u, "").replace(/^(?:你们(?:家|店)?|店里|这家店)的?/u, "");
  const numbered = target.match(numberedMenu);
  let matches: RecordRow[] = [], field: Field | undefined;
  let exact = !!numbered;
  if (numbered) {
    matches = products.filter(row => row.spec?.link === linkNumber(numbered[1]));
    let tail = numbered[2].replace(/^[|｜：:]/u, "");
    if (matches.length === 1) {
      const name = clean(title(matches[0]));
      if (name && tail.startsWith(name)) tail = tail.slice(name.length).replace(/^的/u, "");
    }
    field = tail ? fieldOf(tail) : (intro ? "detail" : previousField(previous) ?? "detail");
    if (!field) return {decision:manual("请确认想问该链接的标价、人数、口味还是套餐内容。","想看这款的菜品、人数，还是标价？")};
  } else {
    for (const row of products) {
      const names = [row.name, title(row), ...(Array.isArray(row.spec?.aliases) ? row.spec.aliases : [])];
      for (const name of names) {
        if (typeof name !== "string") continue;
        const key = clean(name);
        if (!key || !target.startsWith(key)) continue;
        const tail = target.slice(key.length).replace(/^(?:这款|这个)?(?:套餐)?的?/u,"");
        const candidate = tail ? fieldOf(tail) : (intro ? "detail" : previousField(previous) ?? "detail");
        if (candidate) {
          matches.push(row);
          field = candidate;
          exact = key === clean(row.name) || key === clean(title(row));
          break;
        }
      }
    }
    if (!matches.length) {
      const serving = target.match(/^(?:适合)?(\d{1,2}|[一二两三四五六七八九十]{1,3})个?[人位](?:的)?(?:套餐|餐)(?:的)?(.*)$/u);
      if (serving) {
        const count = linkNumber(serving[1]);
        field = intro && !serving[2] ? "detail" : fieldOf(serving[2]);
        if (!field) return;
        matches = products.filter(row => row.category === "套餐" && (!row.spec?.provisional || undatedMenuQuote(row)) &&
          Array.isArray(row.spec?.people) && row.spec.people.length > 0 &&
          count >= row.spec.people[0] && count <= row.spec.people.at(-1)!);
      } else {
        const generic = target.match(/^(套餐|商品)(?:的)?(.*)$/u);
        if (!generic) return;
        field = intro && !generic[2] ? "detail" : fieldOf(generic[2]);
        if (!field) return;
        matches = products.filter(row => row.category === generic[1] && (!row.spec?.provisional || undatedMenuQuote(row)));
      }
    }
  }
  if (matches.length !== 1 || !field)
    return {decision:manual(matches.length > 1 ? "有多个商品符合这个称呼，请确认链接号或完整品名。" : "没有匹配的有效商品资料，请核对链接号、品名或有效期。", "方便说下商品页的链接号或完整品名吗？")};
  return {decision:productField(matches[0], field, exact),row:matches[0]};
}

// Accept a party-size recommendation only when the entire request matches.
export function partyMeal<T extends Record<string, any>>(question: string, rows: T[]) {
  const q = clean(question);
  const match = /^(?:荣山寮(?:村)?有(?:什么|啥)好吃的[,，。?？]?)?(?:我们|我家)?(?:一家|全家|一共)?(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:口人|个人|位|人)(?:一起)?(?:过去|过来|去|来)?(?:吃饭|吃|用餐)?[,，。?？]?(?:适合(?:点|吃)?|推荐(?:一下|个)?|(?:该|应该)?点|选|吃)(?:什么|啥|哪种|哪个|哪款)?套餐(?:好|合适|呢|吗)?$/u.exec(q);
  const number = match?.[1] ?? /^(?:有没有|有|推荐|想找|想要)(?:一[个款份])?适合(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:个?人|位)(?:一起)?(?:吃|用餐)?的套餐(?:吗)?$/u.exec(q)?.[1];
  if (!number) return;
  const size = linkNumber(number);
  const matches = rows.filter(row => {
    const range = row.spec?.people;
    return row.category === "套餐" && row.valid !== false && (!row.spec?.provisional || undatedMenuQuote(row)) &&
      Array.isArray(range) && range.length >= 1 && range.length <= 2 &&
      range.every(n => Number.isInteger(n) && n > 0) && size >= range[0] && size <= range.at(-1);
  });
  const options = matches.flatMap(row => {
    const name = String(row.name).replace(/^\s*\d+号\s*[｜|]\s*/u,"").trim();
    if (!name || !safe(name) || unconfirmed.test(name) || (row.spec?.provisional && commercialCopy.test(name))) return [];
    const flavor = typeof row.spec.flavor === "string" ? row.spec.flavor : "";
    const taste = /不|无|非|可调|可选/.test(flavor) ? "" :
      flavor.match(/(?:^|[，,、；;]|锅底|汤底)(酸辣|香辣|麻辣|椰香|清甜|咸香|清淡|浓香)/u)?.[1] ?? "";
    const range = row.spec.people;
    const label = (row.spec.link ? row.spec.link + "号" : "") + name;
    // The group size is already in the sentence. Strip only the verified serving suffix.
    const suffix = new RegExp("\\s*" + range.join("\\s*[-–—至]\\s*") + "\\s*人餐$","u");
    const shortName = name.replace(suffix,"").trim() || name;
    const short = (row.spec.link ? row.spec.link+"号" : "") + shortName + (taste ? "（"+taste+"）" : "");
    return [{row, range, label, short, taste}];
  });
  options.sort((a,b) => (a.range.at(-1)-a.range[0])-(b.range.at(-1)-b.range[0]) ||
    a.range.at(-1)-b.range.at(-1) || (a.row.spec.link ?? Infinity)-(b.row.spec.link ?? Infinity) ||
    a.label.localeCompare(b.label,"zh-CN") || String(a.row.id).localeCompare(String(b.row.id)));
  const [first,...others] = options;
  if (!first) return;
  const distinct = others.filter(o=>o.label!==first.label &&
    (!o.row.spec.link || o.row.spec.link!==first.row.spec.link));
  const second = distinct.find(o=>o.taste && first.taste && o.taste.includes("辣") !== first.taste.includes("辣")) ??
    distinct.find(o=>o.taste && o.taste!==first.taste) ?? distinct[0];
  if (second) return {
    row:first.row, alternative:second.row,
    text:size+"位可以选"+first.short+"或"+second.short+"。",
  };
  return {row:first.row, text:size+"位可以看看"+first.label+"，标注适合"+first.range.join("–")+"人。"};
}

function reviewSubject(q: string) {
  const category = factCategory(q);
  if (category) return category;
  if (/几点开|营业时间|开门|打烊/.test(q)) return "指定日期的营业时段";
  if (villageTopic(q)) return "荣山寮村庄资料";
  if (isWeatherQuestion(q) || /天气|预报|气温|日落|日出/.test(q)) return "对应地点和时段的天气预报";
  if (/停车|车位/.test(q)) return "停车地点或收费标准";
  if (/几个人|几人|几位|多少人|人数/.test(q)) return "套餐标注人数";
  if (/多少钱|价格|标价|怎么卖/.test(q)) return "商品及有效标价";
  if (/口味|味道/.test(q)) return "商品的标注口味";
  if (/套餐|商品|号|介绍|菜|餐|内容/.test(q)) return "套餐名称和内容";
  return "知识条目的具体适用条件";
}

type Conversation = { priority?: string; intent?: string; seed?: string };
function conversationalText(text: string): Decision {
  return {fact:{text, minimum:"auto", id:null, conversational:true, proof:hash(["conversation",text])}};
}

const discoverFood = /^(?:(?:主播|老板)[，,]?)?(?:(?:你们家?|你家|店里|这家店|咱家|这里|这边|店内)(?:的)?)?(?:有(?:什么|啥|哪些)(?:好吃的|好菜|特色菜|招牌菜|好吃的菜|菜品|好吃的推荐)(?:推荐)?|(?:有)?(?:什么|啥|哪些)(?:菜|套餐)(?:好吃|值得点|推荐)|推荐(?:一下|点|个|几道)?(?:菜品?|套餐|好吃的)|吃点(?:什么|啥)(?:好)?)(?:吗|么)?$/u;
function diningConversation(q: string, rows: RecordRow[], previous?: string): Decision | undefined {
  const menus = rows.filter(row => row.category === "套餐" && (!row.spec?.provisional || undatedMenuQuote(row)));
  if (discoverFood.test(q)) {
    const examples = menus.filter(row => title(row) && safe(caption(row)) && !unconfirmed.test(caption(row)) &&
      !commercialCopy.test(caption(row))).sort((a,b)=>(a.spec?.link ?? Infinity)-(b.spec?.link ?? Infinity));
    const first=examples[0];
    if (!first) return conversationalText("你们几位吃，有偏好的口味吗？");
    const text="菜单里有"+caption(first)+"。你们几位吃？";
    return recordFact(first,text,"auto","名称");
  }
  const number = q.match(numberedMenu);
  const item = (number ? number[2] : q).match(/^(?:这份|这只|这个)?([\p{Script=Han}]{1,14}?)(?:的)?(?:大吗|多大|有多大|多重|有多重|多少斤|几斤|多少克|分量(?:大吗|多少|怎么样)|份量(?:大吗|多少|怎么样))$/u);
  if (!item) return;
  const part = item[1];
  const earlier = previous && !sensitive(previous) ? clean(previous).match(numberedMenu) : undefined;
  const link = number?.[1] ?? earlier?.[1];
  const options = link ? menus.filter(m=>m.spec?.link===linkNumber(link)) : menus;
  const servings = options.flatMap(row=>{
    const clause = row.detail.split(/[，,、；;。]/u).map(s=>s.trim()).find(s=>s.startsWith(part));
    if (!clause) return [];
    const amount = clause.slice(part.length).trim().match(/^(?:约\s*)?(?:半|[一二两三四五六七八九十百\d]+(?:\.\d+)?)\s*(?:公斤|千克|斤|克|只|份|块|条|个|串|片)$/u);
    return amount ? [{row,quantity:part+amount[0].replace(/\s+/gu,"")}] : [];
  });
  if (servings.length===1 && (!link || options.length===1)) {
    const {row,quantity}=servings[0];
    const label=row.spec?.link ? row.spec.link+"号套餐" : title(row);
    const more=/公斤|千克|斤|克/u.test(quantity) ? "。" : "，具体重量还没核实。";
    return recordFact(row,label+"写的是"+quantity+more,"auto","套餐内容");
  }
  if (link) return conversationalText("这款的具体分量还没核实，你想按人数选，还是想知道每份重量？");
  if (servings.length) return conversationalText("不同套餐的分量要分别看，你问的是几号套餐？");
}
const categories = ["营业时间","门店地址","门店信息","常见问题","停车交通","使用规则","环境","套餐","商品"];
export async function automaticDecision(c: PoolClient, owner: string, question: string, mode: AutoReplyMode, now = Date.now(), previous?: string, conversation?: Conversation): Promise<Decision> {
  if (mode !== "auto" && mode !== "smart") return manual("本场已关闭自动发送，可由主播手动回复。");
  if (typeof question !== "string" || !question.trim() || question.length > 300) return manual("请主播确认具体问题。");
  let q = clean(question);
  const risk = sensitive(question.normalize("NFKC"));
  if (risk) return manual(risk);
  const followDay = q.match(/^(?:那|换成)?(今天|明天|后天|今晚|明晚|明早)$/u)?.[1];
  if (followDay && previous && isWeatherQuestion(clean(previous))) {
    const subject = clean(previous).replace(new RegExp(period, "gu"), "");
    if (isWeatherQuestion(followDay + subject)) q = followDay + subject;
  }
  const settings = (await c.query("SELECT merchant_enabled,common_enabled FROM spaces WHERE id=$1", [owner])).rows[0];
  if (!settings) return manual("请确认当前商家工作区。");
  if (mode === "auto" && isGreeting(question.normalize("NFKC").replace(/\s/gu,"")))
    return conversationalText(greeting(question,conversation?.seed ?? question));
  const rows: RecordRow[] = settings.merchant_enabled ? (await c.query(
    "SELECT id,category,name,detail,price,valid_until::text AS expiry,extract(epoch FROM updated)::text AS version,spec FROM knowledge WHERE owner=$1 AND NOT deleted AND category=ANY($2::text[]) AND (valid_until IS NULL OR valid_until >= (now() AT TIME ZONE 'Asia/Shanghai')::date) ORDER BY id",
    [owner,categories],
  )).rows : [];
  const products = rows.filter(row => row.category === "套餐" || row.category === "商品");
  const canClarify = mode === "auto" && settings.merchant_enabled && conversation?.priority === "P2" &&
    !["售后","饮食安全","库存","预约","服务反馈","口味反馈"].includes(conversation.intent ?? "");
  let subject: RecordRow | undefined;
  let weather: ReturnType<typeof forecast> | undefined;

  async function one(part: string): Promise<Decision | undefined> {
    const meal = partyMeal(part, products);
    if (meal?.alternative) return {fact:{
      text:meal.text, id:null, minimum:"auto",
      proof:hash(["party-choice",meal.row.id,meal.row.version,meal.alternative.id,meal.alternative.version,meal.text]),
    }};
    if (meal) return recordFact(meal.row, meal.text, "auto", "适用人数");
    const priorProduct = subject;
    subject = undefined;
    const qualified = part.match(/^(今天|明天|后天|周末|(?:周|星期)[一二三四五六日天])(?:的)?(.+)$/u);
    const day = qualified && factCategory(qualified[2]) === "营业时间" ? qualified[1] : "";
    const cat = day ? "营业时间" : factCategory(part);
    if (cat) {
      const candidates = rows.filter(row => row.category === cat || (row.category === "门店信息" && row.name === cat));
      if (candidates.length !== 1) return manual(cat + (candidates.length ? "有多条有效记录，请确认采用哪条。" : "缺少唯一有效资料，请门店确认。"));
      const row = candidates[0], detail = row.detail.trim();
      const valid = cat === "门店地址" ? /[省市区县村镇街路巷号]/.test(detail)
        : /(?:\d{1,2}\s*[:：点时]|[一二两三四五六七八九十]+点|24小时|全天营业)/.test(detail);
      if (!valid || /优惠|免费|预约|私信|元|可能/.test(detail)) return manual("请核实" + cat + "的具体内容。");
      if (day && (!/每天|每日|周一(?:至|到|[-–~])(?:周)?[日天]|全年无休|全天候/.test(detail) ||
          /除外|例外|节假|另行|调整/.test(detail)))
        return manual("还需确认" + day + "适用的营业时段及例外安排。");
      const result = recordFact(row, cat + "：" + detail, day ? "auto" : "smart", cat);
      if (result.fact) {
        // A navigation search term is optional when the question explicitly asks for the street address.
        const address = cat === "门店地址" && !/导航|怎么[走去]/.test(part)
          ? detail.match(/^([^，,。；;]+)[，,。；;]\s*(?:导航|地图)(?:搜(?:索)?|输入)[“「"]?[^，,。；;]+[。]?$/u)?.[1]
          : undefined;
        result.fact.compact = address || detail;
      }
      return result;
    }
    if (parkingQuestion.test(part)) {
      if (!settings.common_enabled) return manual("本场公共知识库已关闭，请核对停车资料。");
      const text = "高德搜“" + villageParkingMapName + "”。这里没有实时余位，车位多少以现场为准。";
      return {fact:{text,id:null,proof:hash([villageVersion,"停车",text]),minimum:"auto"}};
    }
    const topic = villageTopic(part);
    if (topic) {
      if (!settings.common_enabled) return manual("本场公共知识库已关闭，请确认村庄资料。");
      return {fact:{text:village[topic],id:null,proof:hash([villageVersion,topic]),minimum:topic === "地址" || topic === "村名" ? "smart" : "auto"}};
    }
    if (isWeatherQuestion(part)) {
      if (!settings.common_enabled) return manual("本场公共资料已关闭，请人工确认天气。");
      const dates = part.match(/今天|明天|后天|今晚|明早|明晚|(?:周|星期)[一二三四五六日天]|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]/gu) ?? [];
      const slots = part.match(/今晚|明早|明晚|现在|这会儿|早上|上午|中午|下午|傍晚|晚上/gu) ?? [];
      if (dates.length > 1 || slots.length > 1) return manual("请确认要查询的一个日期和时段。");
      const viewing = viewingQuestion.test(part);
      const result = conditions(part, await (weather ??= forecast()), now, viewing);
      if (result.status !== "可直接答" || !result.reference || /暂时没查到/.test(result.text) ||
          (/风速/.test(part) && !result.text.includes("风速")) ||
          (/晒不晒/.test(part) && !/紫外线|没那么晒/.test(result.text)))
        return mode === "auto" && conversation
          ? conversationalText("暂时没有荣山寮这个时段可核对的最新预报。")
          : manual("还需确认荣山寮对应日期、时段的最新预报。");
      const observed = result.text.match(/^荣山寮(这会儿|\d{2}-\d{2} \d{2}:\d{2}预报)/u)?.[0];
      const metric = /气温|温度|几度|多少度/.test(part) ? /气温-?\d+(?:\.\d+)?℃/u
        : /降雨概率/.test(part) ? /降雨概率\d+(?:\.\d+)?%/u
        : /风速/.test(part) ? /风速\d+(?:\.\d+)?公里\/小时/u
        : /能见度/.test(part) ? /能见度\d+(?:\.\d+)?米/u
        : /(?:紫外线|UV)指数/i.test(part) ? /紫外线指数\d+(?:\.\d+)?/u : undefined;
      const reading = metric && result.text.match(metric)?.[0];
      if (metric && (!observed || !reading)) return manual("该时段缺少所问的气象读数，请人工确认。");
      const solar = /日出|日落/.test(part);
      const text = viewing && result.outlook ? result.outlook :
        /天气/u.test(part) && result.summary ? result.summary :
        observed && reading ? observed + reading + "。" : result.text;
      return {fact:{text,id:null,proof:hash(["weather",result.reference,part]),minimum:(solar && !viewingQuestion.test(part)) || reading ? "smart" : "auto"}};
    }
    if (/^(?:你们|店里|目前|现在)?(?:有哪些套餐|有什么套餐|套餐有哪些|套餐有哪几种)$/.test(part)) {
      const menus = products.filter(row => row.category === "套餐" && (!row.spec?.provisional || undatedMenuQuote(row)));
      if (!menus.length) return manual("没有已核实的在期套餐，请确认套餐资料。");
      const names = menus.map(caption);
      if (new Set(names).size !== names.length || names.some((s,i) => !safe(s) || unconfirmed.test(s) || (menus[i].spec?.provisional && commercialCopy.test(s))))
        return manual("套餐名称有歧义或包含待核内容，请确认套餐清单。");
      return {fact:{text:"已核实的套餐：" + names.join("、") + "。",id:null,proof:hash(menus.map(r=>[r.id,r.version])),minimum:"auto"}};
    }
    const product = productQuery(part, products, priorProduct, previous);
    if (product) { if (product.row) subject=product.row; return product.decision; }
    const name = /^(?:门店|店里|你们店)(?:怎么停车|停车场在哪[里儿]?)$/.test(part) ? "门店停车" : part;
    const faq = rows.filter(row => row.category !== "套餐" && row.category !== "商品" && clean(row.name) === name);
    if (faq.length === 1 && faq[0].detail.trim())
      return recordFact(faq[0],faq[0].detail.trim(),"auto",faq[0].name);
    if (faq.length > 1) return manual("同名知识条目有多条，请确认适用资料。");
  }

  let decision = await one(q);
  if (!decision?.fact && mode==="auto" && settings.merchant_enabled) {
    decision = diningConversation(q,products,previous) ?? decision;
  }
  if (!decision?.fact) {
    // Try the complete question first so conjunctions in a verified product title stay intact.
    const parts = q.split(/(?:[,，、;；?？]\s*(?:还有|另外|以及|顺便问一下|和)?|以及|并且|还有|和)/u).map(clean);
    if (parts.length > 1 && parts.every(Boolean)) {
      if (mode === "smart") return manual("请主播分别核对" + [...new Set(parts.map(reviewSubject))].join("和") + "后回复。");
      subject = undefined;
      const facts: Fact[] = [];
      for (const part of parts) {
        const answer = await one(part);
        if (!answer?.fact && canClarify && (answer?.ask || !answer))
          return conversationalText(answer?.ask ?? "你提了几个问题，想先了解哪一项？");
        if (!answer?.fact) return manual(answer?.reason ??
          "还需确认" + reviewSubject(part) + "，请核对整条问题后回复。");
        if (!facts.some(f => f.proof === answer.fact.proof)) facts.push(answer.fact);
      }
      const join = (lines: string[]) => lines.reduce((left, right) =>
        left + (/[。！？，；]$/.test(left) ? "" : "；") + right);
      const full = join(facts.map(f => f.text));
      const text = fitsPublicReply(full) ? full : join(facts.map(f => f.compact ?? f.text));
      decision = {fact:{
        text, id: facts.every(f => f.id === facts[0].id) ? facts[0].id : null,
        proof: hash(facts.map(f => f.proof)), minimum: "auto",
      }};
    }
  }
  // A low-risk question with no exact knowledge match can still receive a
  // clarification. Explicit manual decisions (e.g. stale evidence) stay manual.
  if (canClarify && decision?.fact === null && decision.ask) return conversationalText(decision.ask);
  if (!decision && canClarify &&
      /[?？吗呢]|怎么|如何|什么|有啥|哪里|多少|哪种|能不能|有没有|请问|想看|想了解|想知道|介绍|推荐|讲讲|说说|帮我/u.test(question)) {
    return conversationalText("这个细节我还没查到，能说下你想了解的具体商品或服务吗？");
  }
  if (!decision?.fact) return decision ?? manual("还需确认" + reviewSubject(q) + "，资料未能唯一对应。");
  const fact = decision.fact;
  if (!safe(fact.text)) return manual("答复含受限内容，请主播核对。");
  if (!fitsPublicReply(fact.text)) {
    if (fact.compact && safe(fact.compact) && fitsPublicReply(fact.compact)) {
      fact.text = fact.compact;
    } else {
      const parts = publicParts(fact.text);
      if (!parts.length) return manual("无法将这条资料整理成有效的公屏消息，请核对原文。");
      fact.parts = parts;
    }
  }
  if (mode === "smart" && decision.fact.minimum === "auto")
    return manual("请确认" + reviewSubject(q) + "与观众所问一致，再手动发送。");
  return decision;
}
