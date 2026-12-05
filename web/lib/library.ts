import type { Item } from "./workspace";
export const libraries = {
  service: "直播服务话术",
  village: "荣山寮村公共知识库",
  merchant: "本店知识库",
} as const;
export type LibraryKey = keyof typeof libraries;
export type Draft = {
  name: string;
  detail: string;
  category: string;
  price: string;
  expiry: string;
  link: string;
  selected: boolean;
  id?: string;
};
export type Section = { start: number; title: string; category?: string };
export type DraftJob = {
  id: string;
  target: LibraryKey;
  state: "queued" | "running" | "ready" | "cancelled" | "failed" | "unknown";
  sections?: Section[];
};
export const categories = [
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
];
export function libraryFor(category: string): LibraryKey {
  return category === "服务话术"
    ? "service"
    : category === "村庄资料"
      ? "village"
      : "merchant";
}
export function fromItem(item: Item): Draft {
  return {
    id: item.id,
    category: item.category,
    name: item.name,
    detail: item.detail,
    price: item.price ?? "",
    expiry: item.expiry ?? "",
    link: item.spec?.link?.toString() ?? "",
    selected: true,
  };
}
export function splitText(text: string) {
  const input = text.trim().replace(/\r\n?/g, "\n");
  if (!input || input.length > 12000)
    throw Error("请输入 1 到 12,000 字的资料。");
  const result: string[] = [];
  for (const line of input.split(/\n+|(?=第\s*\d+\s*号链接)/u)) {
    for (const part of line.split(/(?<=[。！？；])/u)) {
      let s = part.trim();
      while (s.length > 960) {
        const last = Math.max(
          s.lastIndexOf("，", 940),
          s.lastIndexOf("、", 940),
          s.lastIndexOf(" ", 940),
        );
        let n = last > 500 ? last + 1 : 940;
        if (/[\uD800-\uDBFF]/.test(s[n - 1])) n--;
        result.push(s.slice(0, n));
        s = s.slice(n).trim();
      }
      if (s) result.push(s);
    }
  }
  // Keep every source sentence when compacting very long paste operations.
  if (result.length <= 180) return result;
  const merged: string[] = [];
  for (const s of result) {
    if (merged.length && merged.at(-1)!.length + s.length < 130)
      merged[merged.length - 1] += "\n" + s;
    else merged.push(s);
  }
  if (merged.length > 180) throw Error("短句过多，请分两次粘贴。");
  return merged;
}
function localTitle(s: string) {
  const clean = s
    .replace(/^[#\s*•\-·]+/, "")
    .replace(
      /^(?:第?\s*\d+\s*号链接|[一二三四五六七八九十\d]+[、.．])\s*[｜|：:、]?\s*/,
      "",
    );
  const head = clean.split(/[:：丨｜|，,。？?！!；;]|价格|售价/)[0].trim();
  if (
    head.length >= 2 &&
    head.length <= 24 &&
    /[：:｜|？?]|价格|售价/.test(clean)
  )
    return head;
  const themes: [RegExp, string][] = [
    [/停车|车位/, "停车指引"],
    [/预订|预约/, "预约说明"],
    [/营业|开门|关门/, "营业时间"],
    [/交通|公交|打车/, "到达方式"],
    [/退款|退单/, "退款处理"],
    [/日落|晚霞/, "日落观赏"],
    [/鱼市/, "鱼市信息"],
    [/赶海/, "赶海提示"],
    [/打包|外带/, "外带规则"],
    [/地址|导航/, "位置与导航"],
    [/口味|太咸|不好吃/, "口味反馈"],
  ];
  return (
    themes.find(([r]) => r.test(s))?.[1] || (head || clean || s).slice(0, 22)
  );
}
function classify(s: string) {
  if (/套餐|双人餐|人餐/.test(s)) return "套餐";
  if (/号链接|单品|单点/.test(s)) return "商品";
  if (/房型|大床房|双床房/.test(s)) return "房型";
  if (/优惠券|折扣/.test(s)) return "优惠";
  if (/营业时间|开门|关门/.test(s)) return "营业时间";
  if (/预约|订位/.test(s)) return "预约规则";
  if (/停车|车位|交通/.test(s)) return "停车交通";
  if (/门店地址|门店位置/.test(s)) return "门店地址";
  return "常见问题";
}
export function localSections(parts: string[]) {
  const list: Section[] = [];
  let size = 0,
    product = false;
  parts.forEach((p, i) => {
    const heading =
      /^(?:第?\s*\d+\s*号链接|[#【]|[一二三四五六七八九十\d]+[、.．]|问[:：])/.test(
        p,
      );
    const isProduct = /^(?:第?\s*\d+\s*号链接)/.test(p);
    if (isProduct) product = true;
    const title = localTitle(p);
    const distinct =
      !product &&
      !/^(?:答[:：]|[①-⑩]|价格|使用须知|其中|但是|另外|请注意|如有)/.test(p) &&
      (p.length > 12 || /[:：]/.test(p)) &&
      title !== list.at(-1)?.title &&
      !/[?？]$/.test(parts[i - 1] ?? "");
    if (!i || heading || distinct || size + p.length > 970) {
      list.push({ start: i + 1, title, category: classify(p) });
      size = 0;
    }
    size += p.length + 1;
  });
  return list;
}
export function assemble(
  parts: string[],
  sections: Section[],
  target: LibraryKey,
  useModelTitles = false,
): Draft[] {
  if (target === "merchant") {
    const structure = documentSections(parts, sections);
    if (structure) {
      // Use validated model titles when they describe the whole protected block.
      // Keep the original name for products so labels A/B and links stay distinct.
      const model = sections;
      sections = structure.map((block, i) => {
        const index = model.findIndex((x) => x.start === block.start);
        if (
          !useModelTitles ||
          index < 0 ||
          ["商品", "套餐", "房型"].includes(block.category ?? "") ||
          model[index + 1]?.start !== structure[i + 1]?.start
        )
          return block;
        return { ...block, title: model[index].title };
      });
    }
  }
  if (!sections.length || sections[0].start !== 1)
    throw Error("未获得完整的分段，请使用本地整理。");
  const drafts: Draft[] = [];
  for (const [i, section] of sections.entries()) {
    const end = (sections[i + 1]?.start ?? parts.length + 1) - 1;
    if (
      !Number.isInteger(section.start) ||
      end < section.start ||
      end > parts.length
    )
      throw Error("分段不完整，请重新整理。");
    const pieces: string[] = [];
    for (const p of parts.slice(section.start - 1, end)) {
      if (pieces.length && pieces.at(-1)!.length + p.length < 990)
        pieces[pieces.length - 1] += "\n" + p;
      else pieces.push(p);
    }
    pieces.forEach((detail, j) => {
      const merchant = target === "merchant";
      const link =
        merchant && !j
          ? (detail.match(/第?\s*(\d{1,3})\s*号链接/)?.[1] ?? "")
          : "";
      const expiry = detail.match(
        /(?:有效期(?:至)?|截止(?:到)?|截至)\s*[:：]?\s*(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})/,
      );
      let category =
        section.category && categories.includes(section.category)
          ? section.category
          : classify(detail);
      if (link && !["商品", "套餐"].includes(category))
        category = classify(detail) === "套餐" ? "套餐" : "商品";
      drafts.push({
        name: section.title.trim().slice(0, 52) + (j ? "（续" + j + "）" : ""),
        detail,
        category,
        price: merchant && !j ? salePrice(detail, category) : "",
        expiry: expiry
          ? [
              expiry[1],
              expiry[2].padStart(2, "0"),
              expiry[3].padStart(2, "0"),
            ].join("-")
          : "",
        link,
        selected: true,
      });
    });
  }

  return drafts;
}

const plain = (s: string) =>
  s
    .trim()
    .replace(/^[#\s>*_]+|[*_\s]+$/g, "")
    .trim();
const cleanHeading = (s: string) =>
  plain(s)
    .replace(/^[一二三四五六七八九十百\d]+[、.．]\s*/, "")
    .replace(/[：:]$/, "")
    .trim();
const packageHeader =
  /^(?:套餐|餐品|产品|商品|房型)\s*([A-Za-zＡ-Ｚａ-ｚ0-9一二三四五六七八九十]{1,4})\s*[：:、｜|.．\-—]\s*(.+)$/u;
const question = /^(?:Q|问|问题)\s*\d*\s*[:：]\s*(.+)$/i;
const sectionHeader =
  /^(?:[一二三四五六七八九十百]+[、.．]|第[一二三四五六七八九十\d]+[章节])/;
const containers =
  /^(?:特色|推荐|热门|主推|门店|商品|优惠)?(?:套餐|产品|商品|房型|常见问题|常见问答|问答|FAQ)(?:介绍|列表|信息|汇总|说明)?$/i;
const topic =
  /^(?:基本信息|商家信息|门店信息|场地服务|店铺信息|商家简介|商家介绍|场地设施|服务设施|使用须知|.{0,10}(?:规则|须知|政策|话术|指南|注意事项))$/;
function category(title: string) {
  if (/基本信息|商家信息|门店|店铺|商家简介/.test(title)) return "门店信息";
  if (/天气|退款|使用|须知|规则|注意事项/.test(title)) return "使用规则";
  if (/预约/.test(title)) return "预约规则";
  if (/环境|设施|场地/.test(title)) return "环境";
  if (/话术/.test(title)) return "其他";
  return "常见问题";
}
export const isSampleText = (s: string) =>
  /均为虚构|纯属虚构|虚构(?:商家|门店|资料|数据)|仅供.{0,18}(?:功能)?测试|仅用于.{0,15}(?:功能)?测试|不代表真实商家|模拟商家资料/.test(
    s,
  );

// Respect explicit document structure even if a model proposes a break in the
// middle of a product, a numbered rule list or a question and its answer.
export function documentSections(
  parts: string[],
  suggested: Section[],
): Section[] | undefined {
  const result: Section[] = [];
  let lead: number | undefined,
    hasStructure = false;
  const add = (n: number, title: string, kind: string) => {
    const start = lead ?? n;
    lead = undefined;
    if (!result.length && start > 1) {
      const intro = parts.slice(0, start - 1);
      if (
        intro.length === 1 &&
        (/^#/.test(intro[0]) || /^(商家|门店|店铺)?(基本)?信息$/.test(title))
      ) {
        result.push({ start: 1, title, category: kind });
        return;
      }
      result.push({
        start: 1,
        title: plain(intro[0]).slice(0, 45) || "资料概述",
        category: "门店信息",
      });
    }
    result.push({ start, title: title.slice(0, 50), category: kind });
  };
  for (const [i, part] of parts.entries()) {
    const value = plain(part);
    if (!value || (isSampleText(value) && /^(?:注|说明|备注)[:：]/.test(value)))
      continue;
    const n = i + 1;
    const heading = cleanHeading(part);
    const pack = value.match(packageHeader);
    const q = value.match(question);
    const link = value.match(/^第?\s*\d+\s*号链接\s*[｜|：:、\-]?\s*(.*)/);
    if (q) {
      hasStructure = true;
      add(n, q[1].replace(/[？?]$/, ""), "常见问题");
      continue;
    }
    if (pack || link) {
      hasStructure = true;
      const name = pack
        ? value.split(/价格|原价|直播价|售价/)[0]
        : link![1].split(/价格|原价|直播价|售价/)[0] || value;
      add(
        n,
        name.trim(),
        /房型/.test(name) ? "房型" : /套餐|人餐/.test(name) ? "套餐" : "商品",
      );
      continue;
    }
    if (heading.length > 32 || /[。！？；]/.test(heading)) continue;
    if (containers.test(heading)) {
      lead ??= n;
      continue;
    }
    if (
      sectionHeader.test(value) ||
      /^#{2,}\s+/.test(part) ||
      (topic.test(heading) && !/^[-•]/.test(value))
    ) {
      hasStructure = true;
      const hint = suggested.find((x) => x.start === n);
      const kind = category(heading);
      add(
        n,
        heading,
        kind === "常见问题" && hint?.category && hint.category !== "套餐"
          ? hint.category
          : kind,
      );
    }
  }
  if (!hasStructure || !result.length) return;
  return result;
}
export function uniqueDrafts(rows: Draft[]) {
  const exact = new Set<string>();
  const items: Draft[] = [];
  for (const row of rows) {
    const text = [row.name.trim(), row.detail.trim()];
    const key = JSON.stringify([
      ...text,
      row.category,
      row.price,
      row.link,
      row.expiry,
      row.id,
    ]);
    if (exact.has(key)) continue;
    exact.add(key);

    items.push(row);
  }
  return { items, merged: rows.length - items.length };
}
export function salePrice(detail: string, kind: string) {
  if (!["套餐", "商品", "房型", "优惠"].includes(kind)) return "";
  // Redemption periods are not price offer end dates. Never backfill one.
  const pick = (re: RegExp) => {
    const values = new Set(Array.from(detail.matchAll(re), (m) => m[1]));
    return values.size === 1 ? [...values][0] : values.size ? null : undefined;
  };
  const sale = pick(
    /(?:直播(?:间)?(?:优惠|专享|特惠|活动)?价|优惠价|活动价|到手价|直播间只要)\s*[：:]?\s*[¥￥]?\s*(\d{1,8}(?:\.\d\d?)?)(?![\d.]|[ \t]*元?[ \t]*[-~至])/gu,
  );
  if (sale !== undefined) return sale ?? "";
  return (
    pick(
      /(?:价格|售价|定价|单价)\s*[：:]?\s*[¥￥]?\s*(\d{1,8}(?:\.\d\d?)?)(?![\d.]|[ \t]*元?[ \t]*[-~至])/gu,
    ) ?? ""
  );
}

// Format the list without changing the original text retained for editing.
export function displayText(item: Item) {
  const lines = item.detail.split("\n").map((line) =>
    line
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/\*\*/g, "")
      .replace(/^[-*]\s+/, "• "),
  );
  const text = lines
    .filter((line, i) => {
      if (lines.length === 1) return true;
      if (i === 0 && containers.test(cleanHeading(line))) return false;
      if (i < 2 && (line === item.name || cleanHeading(line) === item.name))
        return false;
      return true;
    })
    .join("\n")
    .trim();
  return text || item.detail;
}
