type EventRow = {
  kind: string;
  occurred: string;
  answered: boolean;
  payload: { online: number; intent: string; content: string; stage: number };
};
export function diagnose(events: EventRow[], now: number) {
  const ordered = events
    .filter(
      (e) =>
        Date.parse(e.occurred) >= now - 300000 &&
        Date.parse(e.occurred) <= now + 5000,
    )
    .sort((a, b) => Date.parse(a.occurred) - Date.parse(b.occurred));
  const online = ordered
    .filter((e) => e.kind === "room")
    .slice(-3)
    .map((e) => e.payload.online);
  const recent = ordered.filter((e) => Date.parse(e.occurred) >= now - 120000);
  const host = recent.filter((e) => e.kind === "speech").at(-1)
    ?.payload.content;
  const topics = new Map<string, number>();
  for (const e of recent) {
    if (
      e.kind !== "chat" ||
      e.answered ||
      ["互动", "问候"].includes(e.payload.intent)
    )
      continue;
    const type = e.payload.intent;
    topics.set(type, (topics.get(type) ?? 0) + 1);
  }
  const [topic, count] = [...topics].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const [a, b, c] = online;
  const falling = a > b && b > c && c <= a * 0.85;
  const rising = a < b && b < c && c >= a * 1.15;
  const fact = online.length
    ? "近五分钟在线采样 " + online.join(" → ")
    : "近五分钟暂无在线采样";
  const queue = count
    ? "近两分钟「" + topic + "」待答 " + count + " 条"
    : "近两分钟没有待答咨询";
  let action = "再记录几次在线人数，并在切换讲解时标记环节。";
  let guess = "样本不足以判断变化原因。";
  if (falling) {
    guess = host
      ? "讲解期间在线人数持续下降，内容节奏可能需要调整。"
      : "连续三个采样点下降，缺少同期讲解记录。";
    action = "先用一个问题邀请观众选择想看的内容，稍后对比在线人数。";
  } else if (rising) {
    guess = "三个采样点连续上涨，可再观察当前环节的互动。";
    action = "简短补充本场主题，邀请新观众提问。";
  }
  if (count >= 2) {
    action = "先集中回应" + topic + "问题，核对商家资料后再讲细节。";
    if (!falling && !rising) guess = "多条同类咨询尚未处理，可能是当前关注点。";
  }
  return {
    fact,
    queue,
    host,
    guess,
    action,
    highlight: falling || rising || count >= 2,
  };
}
