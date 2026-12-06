// Shared rules govern spoken suggestions. Prices and source documents retain their original units.
export const policyVersion = "直播服务话术 v2";
export const servicePolicy = {
  口味反馈:
    "先听取感受。亲历体验先致歉，转述先回应顾虑。询问具体菜品或口味，邀请通过平台私信联系门店。",
  天气环境:
    "天气用一两句讲一个玩法。多云或阴天可讲光线柔和；预报紫外线低时可说太阳没那么晒、紫外线也偏低。晴天可看海，有雨先找室内。",
  问候: "纯问候才回招呼。问价先报核实的价格，追问承接上一句，反馈先回应感受。直接说给观众听，不加客服式开场，不写昵称或称呼占位符。",
  订单问题:
    "退款失败和订单纠纷由平台订单渠道承接，避免公开收集个人信息或承诺退款结果。",
  报价: "只引用当前有效的具体商品。没有比价依据时不宣称全网最低、史上最低或绝对最划算。",
  核实进度:
    "有人催问时，说明已查到什么、什么仍待人工确认。没有反馈记录时不声称已经与门店确认。",
};
export const tasteComplaint =
  /难吃|不好吃|吃不惯|味道.{0,3}(不行|差劲|太差|很差)|太咸了|太腻了|太难喝|太柴了/;
export const lowest = /最低(价|吗|了)|最便宜|底价|全网低|还能再低/;
export const verifying =
  /核实(了|好|过|完)|确认(好|过|完)了|问到了吗|查到了吗|真的假的|真的吗|有没有回答|回答了吗|有结果了|所以呢/;
export const forbiddenClaim =
  /全网最低|全网最便宜|史上最低|全网第一|百分百|百分之百|包治|保证退款|保证有位|绝对够吃|今天最低价|保证满意/;
export function feedback(q: string) {
  if (/听说|有人说|据说|别人说|听人说/.test(q))
    return "谢谢您直接问。您听说的是哪道菜呀？如果您自己吃过，也可以在平台私信我们，说说哪儿不合口味。";
  if (/不能说|不让说/.test(q))
    return "当然可以说。很抱歉这次没让您吃满意。方便说说是哪道菜吗？也可以在平台私信我们，让门店了解一下。";
  return "很抱歉这次没让您吃满意。方便说说是哪道菜、哪里不合口味吗？也可以在平台私信我们，我们想听听具体情况，再帮您跟门店沟通。";
}
// Format a yuan-denominated amount at the public reply boundary. Source
// documents, spectator comments, foreign currency and place names stay literal.
export function publicCurrency(text: string) {
  return text.replace(/([0-9０-９零〇一二两三四五六七八九十百千万亿]+(?:[.,，．点][0-9０-９零〇一二两三四五六七八九十百千万亿]+)*)\s*元(?!素|旦|宵|朝|年|化|方程|一次|二次)/gu, "$1米");
}
export function spoken(line: string, unit?: string) {
  return unit === "米" ? publicCurrency(line) : line;
}

// The model writes the delivery around mandatory evidence spans. Only conversational
// connectors are accepted outside the spans, so no new business claim can be inserted.
const transitions = [
  "亲",
  "您好",
  "好的",
  "谢谢您提醒",
  "谢谢您直接问",
  "您看",
  "可以这么选",
  "您要是喜欢这个口味",
  "先说您关心的",
  "我给您说具体点",
  "说到这个",
  "说到价格",
  "关于这个",
  "另外",
  "还有",
  "对了",
  "嗯",
  "呀",
  "呢",
  "哈",
  "哦",
  "啊",
];
const speechSegments = /[^。！？；]+[。！？；]?/gu;
export function planSpeech(answer: string) {
  return (
    answer
      .match(speechSegments)
      ?.map((x) => x.trim())
      .filter(Boolean) ?? []
  );
}
// Alternatives preserve each claim and condition and are selected by the model.
export function phrasing(segment: string) {
  const price = segment.match(/^(\d+号)当前标价(\d+(?:\.\d+)?[米元])。$/);
  if (price) return [segment, price[1] + "链接现在标的是" + price[2] + "。"];
  const checked = segment.match(
    /^我查到(\d+号)的商品标价是(\d+(?:\.\d+)?[米元])。$/,
  );
  if (checked)
    return [
      segment,
      "您刚才问的" + checked[1] + "，商品页标的是" + checked[2] + "。",
    ];
  if (segment === "到手价看商品页，我这边没有更低价的比价依据。")
    return [segment, "到手价以商品页为准，我这边暂时没法确认是不是最低。"];
  if (segment === "有没有其他优惠，还得看您下单时的商品页。")
    return [segment, "下单时还有没有优惠，得看您那边的商品页。"];
  if (segment === "这条链接的标价还没核实，暂时没法报价。")
    return [segment, "这条链接卖多少钱，还得等门店确认。"];
  if (segment === "你问的是几号套餐？")
    return [segment, "您看的是几号链接呀？"];
  if (segment === "您看的几号链接呀？")
    return [segment, "方便说一下您看的链接号吗？"];
  if (segment === "具体辣度和能否调整要向门店确认。")
    return [segment, "您想要的辣度能不能调，还得问一下门店。"];
  return [segment];
}
export function conversationalSpeech(line: string) {
  return line.replace(speechSegments, (part) => phrasing(part)[1] ?? part);
}
export function renderSpeech(plan: string[], pattern: unknown) {
  if (!plan.length || typeof pattern !== "string" || pattern.length > 180)
    return;
  const ids = [...pattern.matchAll(/\{(\d+)(b?)\}/g)].map((m) => Number(m[1]));
  if (ids.length !== plan.length || ids.some((n, i) => n !== i + 1)) return;
  let glue = pattern
    .replace(/\{\d+b?\}/g, "")
    .replace(/[\s，。！？、：；,.!?:;]/g, "");
  if (glue.length > 30) return;
  for (const term of transitions) glue = glue.replaceAll(term, "");
  if (glue) return;
  const result = pattern
    .replace(
      /\{(\d+)(b?)\}/g,
      (_, n, b) =>
        phrasing(plan[Number(n) - 1])[b ? 1 : 0] ?? plan[Number(n) - 1],
    )
    .replace(/([。！？])[，。]/g, "$1")
    .trim();
  const body = modelSpeech(result);
  return body && !forbiddenClaim.test(body) ? body : undefined;
}
export function reviewedFeedback(input: unknown, question: string) {
  const value = modelSpeech(input);
  if (
    value.length < 16 ||
    value.length > 105 ||
    /[\da-z@]/i.test(value) ||
    forbiddenClaim.test(value)
  )
    return;
  if (
    /不能说|不让说/.test(question) &&
    !/可以(说|讲|反馈)|欢迎|当然可以|您说|尽管说/.test(value)
  )
    return;
  if (
    !/菜|口味|味道|哪道|偏咸|偏淡/.test(value) ||
    !/平台.{0,4}私信|后台.{0,3}私信|私信.{0,4}(店铺|门店|我们)/.test(value)
  )
    return;
  if (
    /赔|补偿|报销|退[款钱费]|免单|免费|送您|加微|微信|电话|已经|一定|保证|绝不|肯定|最[好佳]|别乱说|造谣|删评|差评|您自己|不能怪|都是|预制|食材|故障|查实|卫生|[毒病药]|解决好|立刻|马上|食安/.test(
      value,
    )
  )
    return;
  if (
    /听说|有人说|据说/.test(question) &&
    /让您|这次|您的体验|您上次/.test(value)
  )
    return;
  if (!/听说|有人说|据说/.test(question) && !/抱歉|对不起|不好意思/.test(value))
    return;
  return value.trim();
}
const equivalents = [
  ["一整只", "整只", "1只", "一只"],
  ["半只", "半隻"],
  ["商品页面", "商品页"],
  ["商品标价", "当前标价", "页面标价"],
  ["里面有", "里有", "包含"],
  ["我查到", "查到"],
  ["需要", "得要"],
  ["有没有", "是否有"],
  ["多少位", "几位"],
  ["到手价格", "到手价"],
  ["还需要", "还需"],
  ["适合", "适用于"],
];
function canonical(line: string) {
  let normalized = line
    .normalize("NFKC")
    .replace(/[\s，。！？、；,.!?;]/g, "")
    .replace(/^(亲|您好|好的|您看|有的)(?=.)/, "");
  for (const [first, ...others] of equivalents)
    for (const term of others) normalized = normalized.replaceAll(term, first);
  return normalized;
}
export function reviewedFact(input: unknown, answer: string) {
  const value = modelSpeech(input);
  if (
    !value ||
    value.length > 650 ||
    forbiddenClaim.test(value)
  )
    return;
  if (
    JSON.stringify(value.match(/\d+(?:\.\d+)?/g)) !==
    JSON.stringify(answer.match(/\d+(?:\.\d+)?/g))
  )
    return;
  return canonical(value) === canonical(answer) ? value.trim() : undefined;
}
export const welcomeLine = "欢迎来到直播间，想了解什么尽管问。";
const serviceOpening = /^(?:(?:亲|(?:您|你)好[呀啊]?)(?:\s*[，,。.!！、：:]\s*|$))+/u;

// The model receives the question and evidence, never a display name.
export function modelSpeech(value: unknown) {
  if (typeof value !== "string") return "";
  const body = value.trim().replace(serviceOpening, "");
  if (
    /^[@＠]|^[^\s，。！？、,!?；;：:]{1,30}[，,]?\s*(?:您|你)好[呀啊]?(?:[，,。.!！、：:]|$)/u.test(body) ||
    /[【\[<{（(]\s*(?:观众)?(?:昵称|名字|姓名|用户名|nickname)\s*[】\]}>）)]|^(?:x{2,}|某某|昵称)[，,：:]/iu.test(body)
  )
    return "";
  return body;
}

export function addressViewer(
  line: string,
  nickname: unknown,
  followup: boolean,
) {
  if (!line) return line;
  const name = typeof nickname === "string" ? nickname.normalize("NFKC").trim() : "";
  // A saved draft can already carry the old salutation. Match its own viewer literally.
  let body = line;
  for (;;) {
    const afterName = name && body.startsWith(name)
      ? body.slice(name.length).replace(/^[，,]\s*/u, "")
      : "";
    const text = serviceOpening.test(afterName) ? afterName : body;
    const next = text.replace(serviceOpening, "") || text;
    if (next === body) break;
    body = next;
  }
  if (
    followup || body !== welcomeLine ||
    !/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}_·*＊. -]{1,30}$/u.test(name) ||
    !/[\p{L}\p{Extended_Pictographic}]/u.test(name) ||
    /^(?:观众|匿名(?:用户|观众)?|主播补录|用户|游客|访客)\d*$|^x{2,}$|\d{7,}/iu.test(name)
  )
    return body;
  return "欢迎" + name + body.slice("欢迎".length);
}
