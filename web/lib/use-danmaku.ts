import { useEffect, useState } from "react";
import { chapters, clockAt, demoLength, events, points as samples } from "./review-demo";

// Open just before the host answers the family's follow-up about a lighter broth.
const previewAt = 265;
const chats = events.filter(event => event.kind === "chat");
export const previewSelection = chats.findLastIndex(event => event.at <= previewAt);
const lines = [
  "第一次来荣山寮的朋友，需要我说一下导航怎么搜吗？",
  "我把两份锅底放在一起，家里人喜欢浓椰奶还是清甜的椰子汤？",
  "大家准备几个人、几点来？我把用券和到店的规则分开说。",
  "吃完想看日落还是去鱼市？船几点到，我先核实再告诉大家。",
];
const briefs: Record<number, string> = {
  44: "导航搜「阿富哥椰奶鸡（荣山寮店）」，地址是西秀镇荣山寮村 007 号。",
  52: "可导航到荣山寮村第 4 停车场，按现场指引停车。",
  112: "下午三点在午晚市之间。午市到两点，晚市五点开始。",
  188: "1 号双人餐有半只文昌鸡、配菜和芋头饭，168 元。",
  195: "同样是 168 元，1 号是椰奶鸡火锅，7 号是盐焗鸡。",
  234: "一家三口可先看 2、3 号整鸡套餐，再按汤底和饭量选。",
  254: "四位想喝清汤可看 3 号，258 元。2 号是浓椰奶锅，268 元。",
  262: "是的，2 号是一整只鸡，浓椰奶锅底，配芋头饭。",
  264: "你们一家三口想喝清一点，可以看 3 号椰子汤底，配白米饭。",
  294: "刚才没讲清楚。1 号是椰奶鸡火锅，7 号是盐焗鸡，都是 168 元。",
  307: "1 号能否换斑斓锅、是否补差价，要按券面选项核实。",
  356: "券全周可用、免预约。周日晚高峰可能等位，多人或包厢请先问店里。",
  368: "目前看不到实时余位，靠海座位要请门店确认。",
  419: "一桌用一张套餐券。想单加鱼饼，可看 9 号，26 元。",
  472: "这份生蚝的只数还没核实，我查一下商品规格再答复你。",
  550: "这场样例里预计六点左右日落，能否看到要看西边云层。",
  558: "渔船靠岸时间要看当天通知，目前还没核实。",
};
const rows = chats.map(chat => {
  const topic = chat.question?.topic;
  const answer = events.find(event => event.kind === "host" && event.at === chat.question?.answerAt);
  const category = topic === "套餐与锅底" ? "购买意向" : topic === "到店与核销" ? "预约" : topic || "互动";
  const brief = briefs[chat.at] ?? "谢谢你在直播间和我们聊天！";
  return { at: chat.at, answerAt: chat.question?.answerAt, brief, question: [
    chat.name, chat.text, category, clockAt(chat.at), answer?.text ?? brief,
  ] };
});

export function useDanmaku() {
  const [elapsed, seek] = useState(previewAt);
  const [playing, play] = useState(false);
  const [started, setStarted] = useState(false);
  const running = playing && elapsed < demoLength;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => seek(value => Math.min(demoLength, value + 10)), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const visible = rows.filter(row => row.at <= elapsed);
  const points = samples.slice(0, Math.floor(elapsed / 30) + 1);
  const last = points.at(-1)!;
  const before = points[Math.max(0, points.length - 11)];
  const change = last.online - before.online;
  const stage = chapters.findLastIndex(chapter => chapter.at <= elapsed);
  const diagnosis = (last.minute >= 10 ? "近 5 分钟" : "开播以来") + "在线" +
    (change === 0 ? "持平" : (change > 0 ? "增加 " : "减少 ") + Math.abs(change) + " 人");
  function reset() { play(false); seek(previewAt); setStarted(false); }
  function start() { seek(previewAt); setStarted(true); play(true); }
  return { running, start, reset, stop: () => play(false), elapsed, last, before, points, diagnosis,
    stage, topic: lines[stage], finalStage: stage === chapters.length - 1,
    state: !started ? "未开始" : elapsed >= demoLength ? "回放完成" : running ? "模拟回放中" : "已停止",
    questions: visible.map(row => row.question), briefs: visible.map(row => row.brief),
    answered: visible.flatMap((row, i) => row.answerAt !== undefined && row.answerAt <= elapsed ? [i] : []),
  };
}
export type Feed = ReturnType<typeof useDanmaku>;
