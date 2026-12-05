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
): Draft[] {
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
      const price =
        merchant && !j
          ? (detail.match(
              /(?:价格|售价|定价|单价)\s*[：:]?\s*[¥￥]?\s*(\d{1,8}(?:\.\d\d?)?)(?![\d.])(?:\s*元)?(?!\s*[-~至])/u,
            )?.[1] ?? "")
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
        price,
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
  if (drafts.length > 50) throw Error("本次超过 50 条，请分批粘贴。");
  return drafts;
}
