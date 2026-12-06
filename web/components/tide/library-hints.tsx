import type { Workspace } from "@/lib/workspace";
import { libraryFor, libraries } from "@/lib/library";

const terms =
  /双人|四人|烧烤|套餐[AaBb]|停车|车位|鱼市|赶海|日落|晚霞|日出|景点|交通|公交|导航|门票|预约|预订|营业|开门|关门|地址|优惠|退款|退单|投诉|口味|打包|外带|宠物|儿童|包间|充电|公厕|卫生间|团建|海鲜|接送/g;
export function LibraryHints({
  w,
  question,
}: {
  w: Workspace;
  question: string;
}) {
  const q = question.replace(/\s/g, "");
  const keywords = [...new Set(q.match(terms) ?? [])];
  const samples =
    w.session?.mode === "demo" ? (w.data.simulationItems ?? []) : [];
  const matches = [...samples, ...w.data.items]
    .filter((item) => {
      const key = libraryFor(item.category);
      if (
        !item.valid ||
        (key === "merchant" && !item.simulated) ||
        !w.data.options?.[key === "village" ? "common" : "merchant"]
      )
        return false;
      return (
        (item.name.length >= 2 && q.includes(item.name)) ||
        keywords.some(
          (term) => item.name.includes(term) || item.detail.includes(term),
        )
      );
    })
    .slice(0, 3);
  if (!matches.length) return null;
  return (
    <details className="kb-hints">
      <summary>相关知识库资料 · {matches.length} 条</summary>
      {matches.map((item) => (
        <section key={item.id}>
          <b>{item.name}</b>
          <small>
            　{libraries[libraryFor(item.category)]} ·{" "}
            {item.simulated ? "模拟测试" : "本工作区"}
          </small>
          <p>{item.detail}</p>
        </section>
      ))}
    </details>
  );
}
