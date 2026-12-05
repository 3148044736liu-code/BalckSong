import { readFile } from "node:fs/promises";

export const village = {
  地址: "荣山寮村在海南省海口市秀英区西秀镇，位于海口西海岸。",
  介绍: "荣山寮是个老渔村，可以逛沙滩鱼市、看火山石老屋，傍晚到海边看日落。",
  村名: "寮读 liáo，指简易小屋。早年渔民在海边搭茅屋歇脚，后来逐渐定居。",
  观景: "荣山寮海岸朝西，适合看日落。可以提前半小时到允许通行、视野开阔的海边，能否看到还要看天气。",
  停车: "高德搜“荣山寮村第4停车场”，百度搜“西秀镇荣山寮村委会-P2地上停车场”。收费和进村路线看当天现场指引。",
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

export function conditions(q: string, w: Weather | undefined, now: number) {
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
  const age = now - Date.parse(w.updated);
  if (!(age >= -300000 && age <= 10800000)) return missing;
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
    let text = day.slice(5) + " 荣山寮";
    if (solar) text += "预计" + time.slice(11) + (rise ? "日出。" : "日落。");
    if (
      !solar ||
      /天气|雨|云|风|温|能看|看到|看得|晚霞|朝霞|火烧云|一定|适合/.test(q)
    ) {
      const h = w.hourly;
      const target = solar
        ? Date.parse(time + ":00+08:00")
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
      text +=
        h.time[index].slice(11) + "预报" + temp + "℃，降雨概率" + rain + "%。";
      const uv = h.uv_index?.[index],
        code = h.weather_code?.[index],
        wind = h.wind_speed_10m?.[index];
      const sunrise = w.daily.sunrise[i],
        sunset = w.daily.sunset[i];
      const daylight =
        !!sunrise &&
        !!sunset &&
        h.time[index] >= sunrise &&
        h.time[index] < sunset;
      if (!solar) {
        if (
          daylight &&
          typeof uv === "number" &&
          Number.isFinite(uv) &&
          uv >= 0
        )
          text += "这一时段紫外线指数" + uv + (uv < 3 ? "，偏低。" : "。");
        if (
          rain >= 50 ||
          vis < 3000 ||
          (typeof wind === "number" && wind >= 35) ||
          (typeof code === "number" && code >= 51)
        )
          text += "可以先安排室内用餐，出门前再看现场天气。";
        else if (
          daylight &&
          (code === 0 || code === 1 || (code == null && cloud <= 25))
        ) {
          text +=
            (code == null ? "预报云量较少" : "预报晴到少云") +
            "，适合看海拍照。预计" +
            sunset.slice(11) +
            "日落，晚霞要看傍晚云况。";
        } else if (daylight && (code === 3 || cloud >= 75)) {
          text +=
            "这会儿预报云多，光线柔和" +
            (temp >= 18 && temp <= 26 ? "，气温也比较舒适" : "") +
            "，适合逛村拍照。";
        } else if (!daylight) text += "这个时段可以安排室内用餐。";
      }
      if (solar)
        text +=
          "云量" +
          cloud +
          "%，" +
          (rain >= 50 || cloud > 85 || vis < 5000
            ? "观赏条件偏弱。"
            : "能否看见还要看现场。");
    }
    return {
      text,
      status: "可直接答",
      reference: "Open-Meteo · 荣山寮 " + day + " · " + w.updated,
    };
  } catch {
    return missing;
  }
}
