import { useRef, useState } from "react";
import { RiSparkling2Fill, RiCloseLine, RiArrowUpLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import type { Feed } from "@/lib/use-danmaku";
import type { Workspace } from "@/lib/workspace";
import { stages } from "@/lib/demo";

export function Assistant({
  page,
  selected,
  stage,
  feed,
  w,
}: {
  w?: Workspace;
  feed: Feed;
  page: number;
  selected: number | null;
  stage: number;
}) {
  const questions = w
    ? w.messages.map((e) => ["", e.payload.content, "", "", e.payload.reply])
    : feed.questions;
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState("");
  const [answer, setAnswer] = useState("");
  const idle = !!w && !w.active;
  const prompts = ["今天几点开播？", "这条怎么回？", "下场怎么调整？"];
  function ask(text: string) {
    const query = text.trim();
    if (!query) return;
    let result = "演示助手支持回复话术、流量变化、开播时机和复盘建议。";
    if (idle) {
      if (/天气|几点|开播时间/.test(query)) result = "打开「播前策划」查看天气和建议开播时间。";
      else if (/绑定|配对|设备|设置/.test(query)) result = "打开左下角设置，进入「直播间设置」填写房间号或配对采集助手。";
      else result = "当前没有进行中的场次。在直播工作台填写场次名称并开始记录后，可查看本场弹幕和回复建议。";
    } else if (w) {
      const msg = selected === null ? undefined : w.messages[selected];
      result = /流量|下降|在线/.test(query)
        ? w.metrics.length
          ? "本场最近记录的在线人数为 " +
            w.metrics.at(-1)?.payload.online +
            "。无法仅凭在线人数判断原因。"
          : "本场暂无在线人数记录。"
        : /讲什么|互动/.test(query)
          ? "可以介绍当前环节：" + stages[w.session?.stage ?? 0][1]
          : (msg?.payload.reply ?? "请选择本场的一条弹幕。");
    } else if (/下场|下次|下一场|复盘/.test(query))
      result =
        "试着在 17:35 开始展示营地，比原计划提前 5 分钟。用开播后前十分钟的平均停留做对比。";
    else if (/流量|下降|在线|下滑/.test(query))
      result =
        feed.diagnosis +
        "。同期在线人数从 " +
        feed.before.online +
        " 变到 " +
        feed.last.online +
        "，原因还需结合讲解内容和流量来源核实。";
    else if (/几点|开播|天气|日落/.test(query))
      result = "请前往播前策划查看荣山寮最近一次可用的日落预报与建议开播时间。";
    else if (/怎么回|话术|回答|回复/.test(query))
      result =
        page === 1 && selected !== null && questions[selected]
          ? questions[selected][4]
          : stages[page === 1 ? stage : 0][3];
    else if (/讲什么|接下来|互动/.test(query)) result = stages[stage][3];
    setAnswer(result);
    setInput("");
  }
  return (
    <>
      <Button
        variant="secondary"
        leadingIcon={RiSparkling2Fill}
        onClick={() => {
          setAnswer("");
          dialog.current?.showModal();
        }}
      >
        鱼多多
      </Button>
      <dialog ref={dialog} aria-label="鱼多多" className="helper">
        <div className="between">
          <h2>
            <RiSparkling2Fill />
            鱼多多
          </h2>
          <Button
            variant="ghost"
            iconOnly
            leadingIcon={RiCloseLine}
            aria-label="关闭助手"
            onClick={() => dialog.current?.close()}
          />
        </div>
        <small>
          {idle ? "工作台使用指引" : w ? "本场记录 · 规则匹配" : "模拟演示 · 根据当前页面的样例数据回答"}
        </small>
        <h3>
          {idle ? "如何开始记录？" : page === 1 && selected !== null && questions[selected]
            ? questions[selected][1]
            : prompts[page]}
        </h3>
        <div className="prompts">
          {(idle ? ["如何开始记录？", "如何配对设备？", "今天几点开播？"] : [
            prompts[page],
            "在线为什么下降？",
            page === 1 ? "接下来讲什么？" : "开播话术",
          ]).map((text) => (
            <Button
              key={text}
              variant="secondary"
              size="small"
              onClick={() => ask(text)}
            >
              {text}
            </Button>
          ))}
        </div>
        <p role="status">{answer}</p>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
        >
          <input
            autoFocus
            aria-label="提问"
            placeholder="输入想问的问题…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <Button
            type="submit"
            iconOnly
            aria-label="提问助手"
            leadingIcon={RiArrowUpLine}
            disabled={!input.trim()}
          />
        </form>
      </dialog>
    </>
  );
}
