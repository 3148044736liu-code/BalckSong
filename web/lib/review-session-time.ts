const beijingTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai",
  year: "2-digit",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function reviewSessionTime(started: string, ended: string | null): string {
  const startMs = Date.parse(started);
  if (!Number.isFinite(startMs)) return "开播时间未知";
  const { year, month, day, hour, minute } = Object.fromEntries(
    beijingTime.formatToParts(startMs).map(({ type, value }) => [type, value]),
  );
  const startLabel = year + month + day + " " + hour + ":" + minute;
  if (!ended) return startLabel;
  const seconds = Math.floor((Date.parse(ended) - startMs) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return startLabel;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  const length = minutes && remainder ? minutes + "分" + remainder + "秒"
    : minutes ? minutes + "分钟" : remainder + "秒";
  return startLabel + " · " + length;
}
