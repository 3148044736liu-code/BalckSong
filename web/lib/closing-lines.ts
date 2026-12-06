// Keep the order stable so the same session always receives the same sign-off.
export const closingLines = [
  {
    title: "温馨告别",
    text: "好啦，今天就聊到这儿。谢谢大家隔着屏幕陪我吹海风。哪天有空，来荣山寮走走，咱们海边见！",
  },
  {
    title: "下单提醒",
    text: "准备下播啦！还在挑套餐的朋友，记得看一眼适用人数和使用时间，挑个适合自己的。谢谢大家，咱们下次见！",
  },
  {
    title: "邀请关注",
    text: "喜欢荣山寮的朋友，走之前可以点个关注。下次开播，再带你们看看这片海。今天就先到这儿，拜拜！",
  },
  {
    title: "咨询收尾",
    text: "刚来没赶上前面的朋友，想问路线、停车或者预约，都可以给我们留言。今天先聊到这儿，谢谢大家来捧场！",
  },
  {
    title: "海边相约",
    text: "忙了一阵子，也给自己留点看海的时间吧。希望下次见面，咱们能坐在同一片海边吹吹风。今天就先说再见啦！",
  },
  {
    title: "本地邀约",
    text: "海口的老乡、来海南玩的朋友，有空就来荣山寮转转。找个地方坐坐，听听海浪，慢慢逛。好啦，咱们下回见！",
  },
  {
    title: "综合收尾",
    text: "谢谢大家陪我聊到现在。想来的朋友可以先收藏，出发前再核对一下时间和路线。喜欢这里就点个关注，咱们下次直播见！",
  },
  {
    title: "下次想看什么",
    text: "下次来荣山寮，你们想先逛逛村子，还是沿着海边走一圈？把想看的地方留在评论里。今天先收工啦，回头见！",
  },
  {
    title: "出行提醒",
    text: "临下播再提醒一句，来海边之前看看天气，出门记得做好防晒。祝大家一路顺利，在荣山寮玩得开心，拜拜！",
  },
  {
    title: "简短道别",
    text: "谢谢每一位进来打招呼的朋友，也谢谢一直安静看海的你。今天的直播就到这里，咱们下次见！",
  },
] as const;

// Session IDs are random UUIDs. A fixed hash avoids per-render randomness and
// returns the same line across tabs, devices and reconnects without storing it.
export function closingFor(sessionId: string) {
  let seed = 0x811c9dc5;
  for (let i = 0; i < sessionId.length; i++) {
    seed = Math.imul(seed ^ sessionId.charCodeAt(i), 0x01000193);
  }
  return closingLines[(seed >>> 0) % closingLines.length];
}
