import type { DisplayHour } from "./weather";

export type WeatherSource = "weatherapi" | "open-meteo";
export type WeatherTheme = "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "storm" | "snow" | "unknown";

export const weatherThemeLabels: Record<WeatherTheme, string> = {
  clear: "晴朗",
  partly: "局部多云",
  cloudy: "阴天",
  fog: "雾霾",
  drizzle: "细雨",
  rain: "降雨",
  storm: "雷雨",
  snow: "雨雪",
  unknown: "天气状况暂无",
};

type CodedTheme = Exclude<WeatherTheme, "unknown">;

// The providers use separate code sets. Group only conditions that share a sky treatment.
const themeCodes: Record<WeatherSource, Record<CodedTheme, number[]>> = {
  weatherapi: {
    clear: [1000],
    partly: [1003],
    cloudy: [1006, 1009],
    fog: [1012, 1015, 1018, 1021, 1024, 1027, 1030, 1033, 1036, 1039, 1042, 1045, 1048, 1135, 1147],
    drizzle: [1072, 1150, 1153, 1168, 1171],
    rain: [1063, 1180, 1183, 1186, 1189, 1192, 1195, 1198, 1201, 1240, 1243, 1246],
    storm: [1087, 1273, 1276, 1279, 1282],
    snow: [1066, 1069, 1114, 1117, 1204, 1207, 1210, 1213, 1216, 1219, 1222, 1225, 1237, 1249, 1252, 1255, 1258, 1261, 1264],
  },
  "open-meteo": {
    clear: [0],
    partly: [1, 2],
    cloudy: [3],
    fog: [45, 48],
    drizzle: [51, 53, 55, 56, 57],
    rain: [61, 63, 65, 66, 67, 80, 81, 82],
    storm: [95, 96, 99],
    snow: [71, 73, 75, 77, 85, 86],
  },
};

function usable(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function weatherTheme(hour: DisplayHour | null | undefined, source: WeatherSource): WeatherTheme {
  if (!hour) return "unknown";
  const conditions = themeCodes[source];
  const code = hour.conditionCode;
  const coded = code == null ? undefined : (Object.keys(conditions) as CodedTheme[])
    .find(theme => conditions[theme].includes(code));
  if (coded && coded !== "clear" && coded !== "partly" && coded !== "cloudy") return coded;
  if (usable(hour.precipMm) && hour.precipMm > 0) return hour.precipMm < 1 ? "drizzle" : "rain";
  if (coded) return coded;
  if (!usable(hour.cloud)) return "unknown";
  return hour.cloud >= 65 ? "cloudy" : hour.cloud > 20 ? "partly" : "clear";
}

type Advice = { label: string; text: string; keywords: readonly string[] };

export function cameraAdvice({ hour, event, sunrise, source, stale, history, severe }: {
  hour: DisplayHour | null | undefined;
  event: string | null;
  sunrise?: string | null;
  source: WeatherSource;
  stale?: boolean;
  history?: boolean;
  severe?: boolean;
}): Advice {
  if (history) return { label: "历史时段", text: "可对照当时的天气回看现场镜头。", keywords: [] };
  if (!hour) return { label: "镜头建议暂无", text: "当前时段暂无天气资料。", keywords: [] };
  const theme = weatherTheme(hour, source);
  const rain = hour.rainChance;
  const visibility = hour.visibilityKm;
  const wind = hour.gustKph ?? hour.windKph;
  const stamp = Date.parse(hour.time ?? "");
  const sinceSunset = stamp - Date.parse(event ?? "");
  const beforeSunrise = stamp < Date.parse(sunrise ?? "");
  const indoor = { label: "室内探店", text: "镜头留在店内，开场直接介绍门店、主推内容或现场服务。", keywords: ["主推内容", "店内细节", "服务体验"] };

  if (severe || theme === "storm") return {
    ...indoor, label: "优先室内机位",
    text: "该时段有预警或雷雨迹象，优先在店内拍产品细节和现场服务。",
  };
  if (stale) return {
    ...indoor, label: "开播前复核",
    text: "当前预报来自过期缓存。先准备室内机位，开播前复核当地天气。",
  };
  if (["rain", "drizzle", "snow", "fog", "cloudy"].includes(theme) ||
    (usable(rain) && rain >= 65) || (usable(visibility) && visibility < 5) || (usable(wind) && wind >= 40)) return indoor;

  if (beforeSunrise || sinceSunset > 30 * 60000) return {
    label: "夜间探店",
    text: "从有照明的门店入口开场，再切到室内的近景和服务细节。",
    keywords: ["门店灯光", "室内近景", "到店体验"],
  };

  const outdoor = (theme === "clear" || theme === "partly") &&
    usable(rain) && rain <= 35 && usable(hour.precipMm) && hour.precipMm < 0.2 &&
    usable(visibility) && visibility >= 8 && usable(wind) && wind < 40;
  if (outdoor && sinceSunset >= -90 * 60000 && sinceSunset <= 30 * 60000) {
    const twilight = sinceSunset >= 0;
    return {
      label: twilight ? "户外看晚霞" : "户外看夕阳",
      text: "开播前确认西侧天空。条件合适时先拍海面全景，再把镜头转向西边。",
      keywords: ["海面全景", "西侧取景", twilight ? "晚霞" : "日落"],
    };
  }
  if (outdoor && sinceSunset < -90 * 60000) return {
    label: "户外看海",
    text: "确认现场后，从门店周边带观众看海面，再回到主推内容。",
    keywords: ["海面全景", "门店周边", "主推内容"],
  };
  return {
    ...indoor, label: "店内开场",
    text: "开场先拍门店和主推内容。临近开播时，再看现场是否适合加一段海景。",
  };
}
