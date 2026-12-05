import type { NextPlan } from "@/lib/workspace";

export function ReviewChecklist({ plan }: { plan: NextPlan }) {
  return (
    <ul className="review-next" aria-label="下一场执行清单">
      {[
        ["开场", plan.opening],
        ["验证", plan.test],
        ["准备与收尾", plan.check],
      ].map(([label, text]) => (
        <li key={label}>
          <label>
            <input type="checkbox" />
            <span><strong>{label}</strong>{text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
