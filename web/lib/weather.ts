export type Forecast = {
  updated: string;
  timezone: string;
  daily: { time: string[]; sunrise: string[]; sunset: string[] };
  hourly: {
    time: string[];
    temperature_2m: number[];
    cloud_cover: number[];
    precipitation_probability: number[];
    visibility: number[];
    wind_speed_10m: number[];
  };
};
export function dusk(cloud: number, rain: number, visibility: number) {
  if (
    ![cloud, rain, visibility].every(Number.isFinite) ||
    cloud < 0 ||
    rain < 0 ||
    cloud > 100 ||
    rain > 100 ||
    visibility < 0
  )
    throw Error("预报数据缺失");
  if (rain >= 50 || visibility < 5000 || cloud > 85)
    return {
      label: "观赏条件偏弱",
      scene: "室内探店",
      reason: "降雨、厚云或低能见度可能遮挡日落，准备室内镜头。",
      confidence: "低",
    };
  if (cloud >= 25 && cloud <= 70 && rain <= 20 && visibility >= 10000)
    return {
      label: "有机会出现晚霞",
      scene: "海边日落",
      reason: "有一定云层且能见度较好，建议准备海边实景和备用镜头。",
      confidence: "中",
    };
  return {
    label: "晚霞条件不确定",
    scene: "海边探店",
    reason: "建议开播前看一眼西侧天空，再决定是否切换到海边。",
    confidence: "低",
  };
}
export function opportunity(data: Forecast, now = Date.now()) {
  const age = now - Date.parse(data.updated);
  if (
    !Number.isFinite(age) ||
    age < -300000 ||
    age > 3 * 3600000 ||
    data.timezone !== "Asia/Shanghai"
  )
    throw Error("预报已失效");
  const day = data.daily.sunset.findIndex(
    (t) => Date.parse(t + ":00+08:00") - 30 * 60000 > now,
  );
  if (day < 0) throw Error("暂无可用时段");
  const sunset = data.daily.sunset[day];
  const ts = Date.parse(sunset + ":00+08:00");
  const h = data.hourly;
  const index = h.time.findIndex(
    (t) => Math.abs(Date.parse(t + ":00+08:00") - ts) <= 1800000,
  );
  if (index < 0) throw Error("缺少日落时段预报");
  const cloud = h.cloud_cover[index],
    rain = h.precipitation_probability[index],
    visibility = h.visibility[index];
  const temp = h.temperature_2m[index],
    wind = h.wind_speed_10m[index];
  if (![wind, temp].every(Number.isFinite)) throw Error("缺少温度或风速");
  const start = new Date(ts - 30 * 60000).toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return {
    ...dusk(cloud, rain, visibility),
    day: data.daily.time[day],
    sunset: sunset.slice(11),
    sunrise: data.daily.sunrise[day].slice(11),
    hour: h.time[index].slice(11),
    start,
    cloud,
    rain,
    visibility,
    temp,
    wind,
    updated: data.updated,
  };
}
