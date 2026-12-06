import { readFile } from "node:fs/promises";

export const villageParkingMapName = "荣山寮村第4停车场";
export const village = {
  地址: "荣山寮村在海南省海口市秀英区西秀镇，位于海口西海岸。",
  介绍: "荣山寮是个老渔村，可以逛沙滩鱼市、看火山石老屋，傍晚到海边看日落。",
  村名: "寮读 liáo，指简易小屋。早年渔民在海边搭茅屋歇脚，后来逐渐定居。",
  观景: "荣山寮海岸朝西，适合看日落。可以提前半小时到允许通行、视野开阔的海边，能否看到还要看天气。",
  停车: "高德搜“" + villageParkingMapName + "”，百度搜“西秀镇荣山寮村委会-P2地上停车场”。收费和进村路线看当天现场指引。",
  鱼市: "沙滩鱼市跟着渔船走，没有固定开市时间，专程来买鱼建议先看村里最新通知。",
  流水: "渔民把按潮汐安排的一轮作业叫作流水，通常约十天，具体船期得看当日通知。",
  赶海: "赶鱼市是等船买鱼，赶海是在退潮时到开放的滩涂观察海洋生物。",
  公厕: "可以看现场导览图，或到村里的游客到访中心问一下。",
};
export const villageVersion = "荣山寮村公共知识库 · 2026-12-05";

export type Weather = {
  updated: string;
  timezone: string;
  latitude: number;
  longitude: number;
  daily: { time: string[]; sunrise: string[]; sunset: string[] };
  hourly: {
    time: string[];
    temperature_2m: number[];
    cloud_cover: number[];
    precipitation_probability: number[];
    visibility: number[];
    wind_speed_10m?: number[];
    uv_index?: (number | null)[];
    weather_code?: (number | null)[];
  };
};
export async function forecast(): Promise<Weather | undefined> {
  try {
    return JSON.parse(
      await readFile(
        process.env.TIDE_FORECAST ??
          "/var/lib/hai-apps/tide-copilot/forecast/weather.json",
        "utf8",
      ),
    );
  } catch {
    return undefined;
  }
}
export function localDay(now: number) {
  return new Date(now + 28800000).toISOString().slice(0, 10);
}
export function requestedDay(q: string, now: number) {
  const today = localDay(now);
  const date = q.match(/(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})[日号]/);
  if (date && !/号链接/.test(q))
    return [date[1] ?? today.slice(0, 4), date[2] ?? today.slice(5, 7), date[3]]
      .map((x) => x.padStart(2, "0"))
      .join("-");
  if (/周末|哪天|下周|下个月|假期|几号/.test(q)) return "";
  const week = q.match(/(?:周|星期)([日天一二三四五六])/);
  const delta = week
    ? ("日一二三四五六".indexOf(week[1].replace("天", "日")) -
        new Date(today).getUTCDay() +
        7) %
      7
    : /后天/.test(q)
      ? 2
      : /明[天早晚日]/.test(q)
        ? 1
        : /昨天/.test(q)
          ? -1
          : 0;
  return localDay(now + delta * 86400000);
}

function weatherSpeech(q: string, w: Weather, index: number, dayIndex: number) {
  const h = w.hourly;
  const at = h.time[index],
    temp = h.temperature_2m[index],
    rain = h.precipitation_probability[index];
  const uv = h.uv_index?.[index],
    code = h.weather_code?.[index],
    wind = h.wind_speed_10m?.[index];
  const daylight =
    at >= w.daily.sunrise[dayIndex] && at < w.daily.sunset[dayIndex];
  const hasUV = typeof uv === "number" && Number.isFinite(uv) && uv >= 0;
  const lowUV = hasUV && uv < 3;
  const rainLikely = rain >= 50 || (typeof code === "number" && code >= 51);
  const sheltered =
    h.visibility[index] < 3000 ||
    (wind ?? 0) >= 35 ||
    code === 45 ||
    code === 48;
  const sunny =
    code === 0 || code === 1 || (code == null && h.cloud_cover[index] <= 25);
  const asksUV = /紫外线|uv/i.test(q);
  const details: string[] = [];
  if (/气温|温度|几度|多少度|冷不冷|热不热|凉快/.test(q))
    details.push(
      "气温" + temp + "℃" + (temp >= 18 && temp <= 26 ? "，比较舒适" : ""),
    );
  if (/雨/.test(q)) details.push("降雨概率" + rain + "%");
  if (/风/.test(q) && Number.isFinite(wind))
    details.push("风速" + wind + "公里/小时");
  if (/能见度/.test(q)) details.push("能见度" + h.visibility[index] + "米");
  if (asksUV || (/晒/.test(q) && hasUV && !lowUV))
    details.push(
      hasUV
        ? "紫外线指数" + uv + (lowUV ? "，偏低" : uv >= 6 ? "，偏强" : "，中等")
        : "暂时没查到紫外线指数",
    );
  let line: string;
  if (rainLikely) line = "可能下雨，可以先在店里坐坐，等雨歇了再逛村。";
  else if (sheltered) line = "这会儿更适合先安排室内活动。";
  else if (!daylight)
    line = (details.length ? "" : "气温" + temp + "℃，") + "可以先找家店坐坐。";
  else if (sunny)
    line =
      "晴到少云，适合来海边看海拍照。预计" +
      w.daily.sunset[dayIndex].slice(11) +
      "日落。";
  else if (lowUV)
    line =
      "有云遮着，太阳没那么晒" +
      (asksUV ? "" : "，紫外线也偏低") +
      "，适合逛村拍照。";
  else line = "云多的时候光线柔和，适合来村里逛逛、拍拍照。";
  return (details.length ? details.join("，") + "。" : "") + line;
}

export function freshForecast(updated: string | undefined, now = Date.now()) {
  const age = now - Date.parse(updated ?? "");
  return age >= -300000 && age <= 10800000;
}

export function conditions(q: string, w: Weather | undefined, now: number, viewing = false) {
  const day = requestedDay(q, now);
  if (!day) return { text: "您打算哪天来荣山寮？", status: "需追问" };
  const missing = {
    text: "暂未查到最新数据，请稍后再查荣山寮的预报。",
    status: "需实时查询",
  };
  if (
    !w ||
    w.timezone !== "Asia/Shanghai" ||
    !(Math.abs(w.latitude - 20.024) < 0.1) ||
    !(Math.abs(w.longitude - 110.15) < 0.1)
  )
    return missing;
  if (!freshForecast(w.updated, now)) return missing;
  try {
    const i = w.daily.time.indexOf(day);
    const rise = /日出|朝霞/.test(q);
    const time = (rise ? w.daily.sunrise : w.daily.sunset)[i];
    if (
      !time?.startsWith(day + "T") ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(time.slice(11))
    )
      return missing;
    const solar = /日出|日落|夕阳|落日|晚霞|朝霞|火烧云|看得到|能看到/.test(q);
    let outlook: string | undefined;
    let summary: string | undefined;
    let text = day.slice(5) + " 荣山寮";
    if (solar) text += "预计" + time.slice(11) + (rise ? "日出。" : "日落。");
    if (
      !solar || viewing ||
      /天气|雨|云|风|温|能看|看到|看得|晚霞|朝霞|火烧云|一定|适合/.test(q)
    ) {
      const h = w.hourly;
      const period = q.match(
        /清早|早上|上午|中午|下午|傍晚|今晚|明晚|晚上|明早/,
      );
      const hour =
        period &&
        (/早|上午/.test(period[0])
          ? "09"
          : period[0] === "中午"
            ? "12"
            : period[0] === "下午"
              ? "15"
              : period[0] === "傍晚"
                ? "17"
                : "20");
      const target = solar
        ? Date.parse(time + ":00+08:00")
        : hour
          ? Date.parse(day + "T" + hour + ":00:00+08:00")
          : day === localDay(now)
            ? now
            : Date.parse(day + "T12:00:00+08:00");
      const index = h.time.findIndex(
        (t) =>
          t.startsWith(day + "T") &&
          Math.abs(Date.parse(t + ":00+08:00") - target) <= 1800000,
      );
      const rain = h.precipitation_probability[index],
        cloud = h.cloud_cover[index],
        temp = h.temperature_2m[index],
        vis = h.visibility[index];
      if (
        ![rain, cloud, temp, vis].every(Number.isFinite) ||
        rain < 0 ||
        rain > 100 ||
        cloud < 0 ||
        cloud > 100 ||
        vis < 0
      )
        return missing;
      if (!solar) {
        const when =
          day === localDay(now) && !hour
            ? "这会儿"
            : day.slice(5) + " " + h.time[index].slice(11) + "预报";
        summary = "荣山寮" + day.slice(5) + " " + h.time[index].slice(11) + "预报：气温" + temp +
          "℃，降雨概率" + rain + "%，云量" + cloud + "%。";
        text = "荣山寮" + when + weatherSpeech(q, w, index, i);
      } else {
        text +=
          h.time[index].slice(11) +
          "预报" +
          temp +
          "℃，降雨概率" +
          rain +
          "%。";
      }
      if (solar) {
        const weak = rain >= 50 || cloud > 85 || vis < 5000;
        const event = rise ? "日出" : "日落";
        const subject = q.match(/晚霞|朝霞|火烧云/u)?.[0] ?? event;
        outlook = day.slice(5) + "荣山寮预计" + time.slice(11) + event + "，云量" + cloud + "%。" +
          (weak ? subject + "观赏条件偏弱，能否看到要看现场。" : subject + "能否看到，还要看现场云层。");
        text +=
          "云量" +
          cloud +
          "%，" +
          (weak
            ? "观赏条件偏弱。"
            : "能否看见还要看现场。");
      }
    }
    return {
      text,
      status: "可直接答",
      outlook, summary,
      reference: "Open-Meteo · 荣山寮 " + day + " · " + w.updated,
    };
  } catch {
    return missing;
  }
}
