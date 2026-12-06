import type { WeatherTheme } from "./weather-presentation.ts";

export type TopicKnowledge = {
  id: string;
  name: string;
  category: string;
  detail?: string;
  valid: boolean;
  expiry?: string | null;
};

const indoorTerms = ["室内", "包厢", "雨天", "避雨", "休息区", "洗手间", "门店配套", "店内", "展厅"];
const coastTerms = ["海景", "海岸", "海滩", "沙滩", "海边", "观海", "观景", "夕阳", "日落", "晚霞", "户外", "阳光"];
const nightTerms = ["夜景", "夜间", "夜宵", "灯光", "照明", "营业时间", "夜市", "夜晚"];

const wetThemes: readonly WeatherTheme[] = ["drizzle", "rain", "storm"];
const indoorPrompts = ["室内配套", "店内环境", "产品细节", "服务流程", "到店指引", "入口近景", "空间动线", "店内亮点"];

function topicPlan(label: string, theme: WeatherTheme) {
  switch (label) {
    case "历史时段":
    case "镜头建议暂无":
      return { prompts: [], terms: [] };
    case "夜间探店":
      return {
        prompts: ["门头取景", "夜间动线", "入口近景", "店内氛围", "服务细节", "门店故事", "营业时间", "夜景构图"],
        terms: nightTerms,
      };
    case "户外看晚霞":
      return {
        prompts: ["大海", "晚霞色带", "地平线取景", "海面倒影", "霞光变化", "海岸轮廓", "海岸路线", "暮色过渡"],
        terms: coastTerms,
      };
    case "户外看夕阳":
      return {
        prompts: ["大海", "阳光", "日落方向", "海岸路线", "光影变化", "逆光构图", "云层变化", "取景角度"],
        terms: coastTerms,
      };
    case "户外看海":
      return {
        prompts: ["大海", "阳光", "海岸路线", "观海角度", "步行路线", "海浪声", "海岸全景", "近景转场"],
        terms: coastTerms,
      };
    default: {
      const prompts = wetThemes.includes(theme)
        ? ["室内配套", "店内座位", "避雨动线", "店内环境", "产品细节", "服务流程", "到店指引", "入口近景"]
        : [...indoorPrompts];
      return { prompts, terms: indoorTerms };
    }
  }
}

export function cameraCue(label: string, theme: WeatherTheme): string {
  switch (label) {
    case "历史时段":
      return "对照当时天气回看镜头。";
    case "镜头建议暂无":
      return "";
    case "户外看晚霞":
      return "确认西侧天空后，从海面推向霞光。";
    case "户外看夕阳":
      return "确认西侧天空后，先拍海面再转向夕阳。";
    case "户外看海":
      return "确认机位后，先拍海面全景，再回到主推内容。";
    case "夜间探店":
      return "从有照明的入口开场，再切到店内近景。";
    case "开播前复核":
      return "先复核当地天气，备好室内机位。";
    case "优先室内机位":
      return "优先留在室内，从产品或服务近景开场。";
    default:
      return wetThemes.includes(theme)
        ? "镜头留在室内，直接介绍主推内容。"
        : "先拍店内环境，再切到产品或服务细节。";
  }
}

function matchesFor(text: string, terms: readonly string[]) {
  const normalized = text.replace(/\s+/g, "");
  return terms.reduce((count, term) => count + Number(normalized.includes(term)), 0);
}

export function openingTopics({ label, theme, knowledge, day }: {
  label: string; theme: WeatherTheme; knowledge: readonly TopicKnowledge[]; day: string;
}) {
  const { prompts, terms } = topicPlan(label, theme);
  if (!terms.length) return { prompts, matches: [] };

  // Rank names ahead of related details. The UI only displays names from the existing workspace.
  const ranked = knowledge
    .filter(item => item.valid && item.name.trim() && (!item.expiry || item.expiry.slice(0, 10) >= day))
    .map(item => ({
      item,
      score: matchesFor(item.name, terms) * 4 + matchesFor(item.category, terms) * 2 + matchesFor(item.detail ?? "", terms),
    }))
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score);

  const unique = new Map<string, TopicKnowledge>();
  for (const { item } of ranked) {
    const name = item.name.trim();
    if (!unique.has(name)) unique.set(name, { ...item, name });
    if (unique.size === 3) break;
  }
  return { prompts, matches: [...unique.values()] };
}
